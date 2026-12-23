import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { renderReport, runBench, summarize } from "../src/bench.ts";
import { loadConfig } from "../src/config.ts";
import { MockModelClient } from "../src/model/mock.ts";
import type { Runtime } from "../src/runtime.ts";
import { createApp } from "../src/server.ts";
import { TASKS } from "../src/tasks.ts";
import { DEFAULT_CAPTURE } from "../src/tracing.ts";
import { dataset, makeAgent } from "./helpers.ts";

const model = new MockModelClient();
const runtime: Runtime = {
  config: loadConfig({}),
  sentry: { enabled: false, capture: DEFAULT_CAPTURE },
  dataset,
  model,
  agents: { before: makeAgent("before", model), after: makeAgent("after", model) },
  notices: [],
};

describe("web demo server", () => {
  const server = createApp(runtime);
  let base = "";

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const post = (body: unknown, headers: Record<string, string> = { "content-type": "application/json" }): Promise<Response> =>
    fetch(`${base}/api/chat`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

  it("serves the page with a strict content security policy", async () => {
    const response = await fetch(`${base}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    assert.match(response.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(await response.text(), /Shaadi Desk/);
    assert.equal((await fetch(`${base}/app.js`)).status, 200);
    assert.equal((await fetch(`${base}/style.css`)).status, 200);
    for (const file of ["api.js", "trace.js", "theme.css", "icon.svg", "replay.html", "replay.js", "replay.css"]) {
      assert.equal((await fetch(`${base}/${file}`)).status, 200, file);
    }
  });

  it("describes itself", async () => {
    const info = (await (await fetch(`${base}/api/info`)).json()) as { isMockModel: boolean; sentryEnabled: boolean; samples: unknown[] };
    assert.equal(info.isMockModel, true);
    assert.equal(info.sentryEnabled, false);
    assert.equal(info.samples.length, TASKS.length);
  });

  it("answers a question and continues the same conversation", async () => {
    const task = TASKS.find((candidate) => candidate.id === "hotel-rooms");
    assert.ok(task?.turns[0] && task.turns[1]);
    const first = (await (await post({ mode: "after", message: task.turns[0].prompt })).json()) as { sessionId: string; turn: number; answer: string; steps: unknown[]; traceId: string | null };
    assert.match(first.sessionId, /^conv_/);
    assert.equal(first.turn, 1);
    assert.match(first.answer, /outstation guests have confirmed/);
    assert.ok(first.steps.length >= 3);
    assert.equal(first.traceId, null, "no trace id when Sentry is off");

    const second = (await (await post({ mode: "after", message: task.turns[1].prompt, sessionId: first.sessionId })).json()) as { sessionId: string; turn: number; answer: string };
    assert.equal(second.sessionId, first.sessionId);
    assert.equal(second.turn, 2);
    assert.match(second.answer, /rooms/);
  });

  it("starts a new conversation for an unknown id or a different mode", async () => {
    const first = (await (await post({ mode: "after", message: "hello" })).json()) as { sessionId: string };
    const unknown = (await (await post({ mode: "after", message: "hello", sessionId: "conv_00000000-0000-4000-8000-000000000000" })).json()) as { sessionId: string; turn: number };
    assert.notEqual(unknown.sessionId, "conv_00000000-0000-4000-8000-000000000000");
    assert.equal(unknown.turn, 1);
    const switched = (await (await post({ mode: "before", message: "hello", sessionId: first.sessionId })).json()) as { sessionId: string; agent: string };
    assert.notEqual(switched.sessionId, first.sessionId);
    assert.equal(switched.agent, "shaadi-desk-v1");
  });

  it("rejects bad input with a 4xx and a reason", async () => {
    const cases: Array<[unknown, number, RegExp]> = [
      [{ mode: "sideways", message: "hi" }, 400, /mode/],
      [{ mode: "after", message: "   " }, 400, /non-empty/],
      [{ mode: "after", message: 42 }, 400, /non-empty string/],
      [{ mode: "after", message: "x".repeat(2_001) }, 400, /at most 2000/],
      [{ mode: "after", message: "hi", sessionId: "../../etc/passwd" }, 400, /sessionId/],
      [[1, 2], 400, /JSON object/],
      ["{not json", 400, /valid JSON/],
      [{ mode: "after", message: "x".repeat(20_000) }, 413, /too large/],
    ];
    for (const [body, status, reason] of cases) {
      const response = await post(body);
      assert.equal(response.status, status, JSON.stringify(body).slice(0, 60));
      assert.match(((await response.json()) as { error: string }).error, reason);
    }
    assert.equal((await post({ mode: "after", message: "hi" }, { "content-type": "text/plain" })).status, 415);
    assert.equal((await fetch(`${base}/api/chat`)).status, 405);
    assert.equal((await fetch(`${base}/package.json`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
  });
});

describe("benchmark", () => {
  it("runs every task in both modes and reports v2 ahead on correctness, errors and tokens", async () => {
    const rows = await runBench(runtime, { modes: ["before", "after"], tasks: TASKS, repeat: 1, delayMs: 0 });
    const turns = TASKS.reduce((sum, task) => sum + task.turns.length, 0);
    assert.equal(rows.length, turns * 2);

    const before = summarize(rows, "before");
    const after = summarize(rows, "after");
    assert.equal(after.correct, turns);
    assert.equal(after.toolErrors, 0);
    assert.ok(before.correct < turns);
    assert.ok(before.toolErrors > 0);
    assert.ok(after.inputTokens < before.inputTokens / 2);
    assert.equal(before.costUsd, undefined, "no cost without configured prices");

    const multiTurn = rows.filter((row) => row.taskId === "hotel-rooms" && row.mode === "after");
    assert.equal(new Set(multiTurn.map((row) => row.conversationId)).size, 1, "turns of one task share a conversation id");
    assert.equal(new Set(rows.map((row) => row.conversationId)).size, TASKS.length * 2);
    assert.ok(rows.every((row) => /^[A-Za-z0-9_-]+$/.test(row.conversationId)), "conversation ids are short and opaque");

    for (const markdown of [false, true]) {
      const report = renderReport(rows, ["before", "after"], markdown);
      assert.match(report, /input tokens/);
      assert.match(report, /shaadi-desk-v1/);
      assert.doesNotMatch(report, /NaN|undefined/);
    }
  });
});
