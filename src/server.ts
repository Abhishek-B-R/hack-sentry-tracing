/**
 * Web demo: a small chat page for talking to either agent version, with the
 * steps of each turn shown next to the answer. Plain node:http, no framework.
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Sentry from "@sentry/node";
import { createSession } from "./agent.ts";
import type { Session } from "./agent.ts";
import { AGENT_NAMES, describeStartupError } from "./config.ts";
import type { Mode } from "./config.ts";
import { createRuntime } from "./runtime.ts";
import type { Runtime } from "./runtime.ts";
import { TASKS } from "./tasks.ts";
import { flushSentry } from "./tracing.ts";

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const STATIC_FILES: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/style.css": { file: "style.css", type: "text/css; charset=utf-8" },
};

const MAX_BODY_BYTES = 16 * 1024;
const MAX_MESSAGE_CHARS = 2_000;
const MAX_SESSIONS = 200;
const SESSION_TTL_MS = 60 * 60 * 1000;
const MAX_CONCURRENT_TURNS = 4;
const SESSION_ID_PATTERN = /^conv_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

class HttpError extends Error {
  override name = "HttpError";
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface SessionEntry {
  session: Session;
  lastUsed: number;
  busy: boolean;
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const contentType = request.headers["content-type"] ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) throw new HttpError(415, "Send application/json");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "Request body is too large");
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Request body is not valid JSON");
  }
}

function parseChatRequest(body: unknown): { mode: Mode; message: string; sessionId: string | undefined } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new HttpError(400, "Body must be a JSON object");
  const { mode, message, sessionId } = body as Record<string, unknown>;
  if (mode !== "before" && mode !== "after") throw new HttpError(400, 'mode must be "before" or "after"');
  if (typeof message !== "string" || message.trim() === "") throw new HttpError(400, "message must be a non-empty string");
  if (message.length > MAX_MESSAGE_CHARS) throw new HttpError(400, `message must be at most ${MAX_MESSAGE_CHARS} characters`);
  if (sessionId !== undefined && (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId))) {
    throw new HttpError(400, "sessionId is malformed");
  }
  return { mode, message: message.trim(), sessionId: sessionId as string | undefined };
}

export function createApp(runtime: Runtime): Server {
  const sessions = new Map<string, SessionEntry>();
  let activeTurns = 0;

  const pruneSessions = (now: number): void => {
    for (const [id, entry] of sessions) {
      if (!entry.busy && now - entry.lastUsed > SESSION_TTL_MS) sessions.delete(id);
    }
    // Still over the cap: drop the least recently used idle sessions.
    if (sessions.size >= MAX_SESSIONS) {
      const idle = [...sessions.entries()].filter(([, entry]) => !entry.busy).sort(([, a], [, b]) => a.lastUsed - b.lastUsed);
      for (const [id] of idle.slice(0, sessions.size - MAX_SESSIONS + 1)) sessions.delete(id);
    }
  };

  const handleChat = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const { mode, message, sessionId } = parseChatRequest(await readJsonBody(request));
    // Checked before a session is created, so a burst of rejected requests cannot push out real conversations.
    if (activeTurns >= MAX_CONCURRENT_TURNS) throw new HttpError(429, "The demo is busy, try again in a moment");
    const now = Date.now();
    // A known id continues that conversation. Anything else gets a fresh, server-generated id.
    let entry = sessionId ? sessions.get(sessionId) : undefined;
    if (entry && entry.session.mode !== mode) entry = undefined;
    if (!entry) {
      pruneSessions(now);
      if (sessions.size >= MAX_SESSIONS) throw new HttpError(503, "Too many open conversations, try again shortly");
      entry = { session: createSession(mode, { userId: "web-demo" }), lastUsed: now, busy: false };
      sessions.set(entry.session.id, entry);
    }
    if (entry.busy) throw new HttpError(409, "This conversation is still answering the previous message");

    entry.busy = true;
    // Taken now because a failed turn is rolled back and does not advance the counter.
    const turn = entry.session.turns + 1;
    activeTurns += 1;
    // The request span is the trace root; give it a name that says what it is.
    const requestSpan = Sentry.getActiveSpan();
    if (requestSpan) Sentry.updateSpanName(Sentry.getRootSpan(requestSpan), "POST /api/chat");
    try {
      const result = await runtime.agents[mode].runTurn(entry.session, message);
      sendJson(response, 200, {
        sessionId: entry.session.id,
        agent: AGENT_NAMES[mode],
        turn,
        answer: result.answer,
        stopReason: result.stopReason,
        steps: result.steps,
        totals: {
          modelCalls: result.modelCalls,
          toolCalls: result.toolCalls,
          toolErrors: result.toolErrors,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          usageEstimated: result.usageEstimated,
          costUsd: result.costUsd ?? null,
          durationMs: result.durationMs,
        },
        traceId: result.traceId ?? null,
      });
    } finally {
      entry.busy = false;
      entry.lastUsed = Date.now();
      activeTurns -= 1;
    }
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = (request.url ?? "/").split("?", 1)[0] ?? "/";
    if (request.method === "GET" && path === "/api/info") {
      sendJson(response, 200, {
        model: runtime.model.model,
        provider: runtime.model.provider,
        isMockModel: runtime.model.isMock,
        sentryEnabled: runtime.sentry.enabled,
        agents: AGENT_NAMES,
        guestCount: runtime.config.guestCount,
        samples: TASKS.map((task) => ({ id: task.id, title: task.title, prompts: task.turns.map((turn) => turn.prompt) })),
      });
      return;
    }
    if (path === "/api/chat") {
      if (request.method !== "POST") throw new HttpError(405, "Use POST");
      await handleChat(request, response);
      return;
    }
    const asset = STATIC_FILES[path];
    if (asset && (request.method === "GET" || request.method === "HEAD")) {
      const content = await readFile(join(WEB_ROOT, asset.file));
      response.writeHead(200, { ...SECURITY_HEADERS, "content-type": asset.type });
      response.end(request.method === "HEAD" ? undefined : content);
      return;
    }
    throw new HttpError(404, "Not found");
  };

  return createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      // The client went away mid-request. Nobody is left to answer and nothing is wrong here.
      if (request.destroyed && !request.complete && !(error instanceof HttpError)) return;
      const status = error instanceof HttpError ? error.status : 500;
      // Client mistakes get their message back; anything else is logged here and kept vague on the wire.
      if (status === 500) console.error(error);
      if (response.headersSent) {
        response.destroy();
        return;
      }
      sendJson(response, status, { error: error instanceof HttpError ? error.message : "Internal server error" });
    });
  });
}

async function main(): Promise<void> {
  const runtime = createRuntime({ environment: "demo" });
  const server = createApp(runtime);
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(error.code === "EADDRINUSE" ? `Port ${runtime.config.port} is in use. Set PORT to another port.` : error);
    process.exit(1);
  });
  server.listen(runtime.config.port, runtime.config.host, () => {
    console.log(`Shaadi Desk demo: http://${runtime.config.host}:${runtime.config.port}`);
    console.log(`model: ${runtime.model.model} (${runtime.model.provider})`);
    for (const notice of runtime.notices) console.log(`note: ${notice}`);
  });
  const shutdown = (): void => {
    server.close(() => {
      void flushSentry().finally(() => process.exit(0));
    });
    server.closeIdleConnections();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(describeStartupError(error));
    process.exitCode = 1;
  });
}
