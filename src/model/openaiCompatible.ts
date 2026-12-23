import { randomUUID } from "node:crypto";
import type { ModelConfig } from "../config.ts";
import { estimateRequestTokens } from "../tokens.ts";
import { ModelError } from "./types.ts";
import type { ChatMessage, ChatRequest, ChatResponse, ModelClient, TokenUsage, ToolCall } from "./types.ts";

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
const ERROR_BODY_PREVIEW_CHARS = 300;

export interface OpenAICompatibleOptions {
  config: ModelConfig;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Several servers parse the arguments of earlier tool calls and reject the whole
 * request when they are not a JSON object. A malformed call must stay a tool error
 * the model can recover from, so it is replayed with empty arguments.
 */
function toWireArguments(raw: string): string {
  try {
    return isObject(JSON.parse(raw)) ? raw : "{}";
  } catch {
    return "{}";
  }
}

function toWireMessage(message: ChatMessage): Json {
  switch (message.role) {
    case "system":
    case "user":
      return { role: message.role, content: message.content };
    case "tool":
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
    case "assistant": {
      const wire: Json = { role: "assistant", content: message.content === "" ? null : message.content };
      if (message.toolCalls.length > 0) {
        wire.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: toWireArguments(call.arguments) },
        }));
      }
      return wire;
    }
  }
}

function readNonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

function parseToolCalls(raw: unknown): ToolCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: ToolCall[] = [];
  for (const item of raw) {
    if (!isObject(item) || !isObject(item.function)) continue;
    const name = item.function.name;
    if (typeof name !== "string" || name === "") continue;
    const args = item.function.arguments;
    calls.push({
      // The generated id must be unique across the conversation, not just this response: results are matched by id.
      id: typeof item.id === "string" && item.id !== "" ? item.id : `call_${randomUUID()}`,
      name,
      // Some endpoints return arguments as an object rather than a JSON string.
      arguments: typeof args === "string" ? args : JSON.stringify(args ?? {}),
    });
  }
  return calls;
}

/** Message content is a string, or on some endpoints a list of typed parts. */
function readContent(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (!Array.isArray(raw)) return "";
  return raw.map((part) => (isObject(part) && part.type === "text" && typeof part.text === "string" ? part.text : "")).join("");
}

/** Some open-weight models return their reasoning inline as a leading <think> block. It is not part of the answer. */
function splitInlineReasoning(content: string): { content: string; reasoning: string | undefined } {
  const match = /^\s*<think>([\s\S]*?)<\/think>\s*/.exec(content);
  if (!match) return { content, reasoning: undefined };
  return { content: content.slice(match[0].length), reasoning: match[1]?.trim() || undefined };
}

function parseUsage(raw: unknown, request: ChatRequest, content: string, toolCalls: ToolCall[]): TokenUsage {
  if (isObject(raw)) {
    const inputTokens = readNonNegativeInt(raw.prompt_tokens);
    const outputTokens = readNonNegativeInt(raw.completion_tokens);
    if (inputTokens !== undefined && outputTokens !== undefined) {
      const usage: TokenUsage = { inputTokens, outputTokens, estimated: false };
      const cached = isObject(raw.prompt_tokens_details) ? readNonNegativeInt(raw.prompt_tokens_details.cached_tokens) : undefined;
      const reasoning = isObject(raw.completion_tokens_details)
        ? readNonNegativeInt(raw.completion_tokens_details.reasoning_tokens)
        : undefined;
      // Cached and reasoning counts are subsets of the totals; clamp so a sloppy endpoint cannot push costs negative.
      if (cached !== undefined) usage.cachedInputTokens = Math.min(cached, inputTokens);
      if (reasoning !== undefined) usage.reasoningTokens = Math.min(reasoning, outputTokens);
      return usage;
    }
  }
  const outputChars = content.length + toolCalls.reduce((sum, call) => sum + call.name.length + call.arguments.length, 0);
  return {
    inputTokens: estimateRequestTokens(request.messages, request.tools),
    outputTokens: Math.ceil(outputChars / 4),
    estimated: true,
  };
}

function retryDelayMs(attempt: number, retryAfterHeader: string | null): number {
  const retryAfterSeconds = !retryAfterHeader?.trim() ? Number.NaN : Number(retryAfterHeader);
  if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    return Math.min(retryAfterSeconds * 1_000, MAX_BACKOFF_MS);
  }
  const backoff = BASE_BACKOFF_MS * 2 ** attempt;
  return Math.min(backoff + Math.random() * 250, MAX_BACKOFF_MS);
}

/** Chat Completions over plain fetch, for any OpenAI-compatible endpoint (OpenRouter, Groq, Ollama, vLLM, ...). */
export class OpenAICompatibleClient implements ModelClient {
  readonly model: string;
  readonly provider: string;
  readonly isMock = false;
  readonly #config: ModelConfig;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(options: OpenAICompatibleOptions) {
    this.#config = options.config;
    this.model = options.config.model;
    this.provider = options.config.provider;
    this.#timeoutMs = options.timeoutMs;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const body: Json = {
      model: this.#config.model,
      messages: request.messages.map(toWireMessage),
      temperature: request.temperature,
    };
    if (request.tools.length > 0) {
      body.tools = request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
    }
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
    const payload = JSON.stringify(body);

    let lastError: ModelError | undefined;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const outcome = await this.#attempt(payload);
      if (outcome.ok) return this.#parse(outcome.json, request, attempt);
      lastError = outcome.error;
      lastError.retries = attempt;
      if (!outcome.retryable || attempt === MAX_RETRIES) break;
      await this.#sleep(retryDelayMs(attempt, outcome.retryAfter));
    }
    throw lastError ?? new ModelError("model_request_failed", "Model request failed");
  }

  async #attempt(
    payload: string,
  ): Promise<{ ok: true; json: unknown } | { ok: false; error: ModelError; retryable: boolean; retryAfter: string | null }> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.#config.apiKey) headers.authorization = `Bearer ${this.#config.apiKey}`;

    let response: Response;
    let text: string;
    try {
      response = await this.#fetch(`${this.#config.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: payload,
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
      // Reading the body can fail the same ways the request can: a timeout or a dropped connection.
      text = await response.text();
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        retryable: true,
        retryAfter: null,
        error: timedOut
          ? new ModelError("model_timeout", `Model request timed out after ${this.#timeoutMs} ms`)
          : new ModelError("model_network_error", `Could not reach the model endpoint: ${detail}`),
      };
    }

    if (!response.ok) {
      const preview = text.slice(0, ERROR_BODY_PREVIEW_CHARS).replace(/\s+/g, " ");
      return {
        ok: false,
        retryable: RETRYABLE_STATUS.has(response.status),
        retryAfter: response.headers.get("retry-after"),
        error: new ModelError(`model_http_${response.status}`, `Model endpoint returned HTTP ${response.status}: ${preview}`, response.status),
      };
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        ok: false,
        retryable: false,
        retryAfter: null,
        error: new ModelError("model_bad_response", "Model endpoint returned a body that is not JSON"),
      };
    }
    if (isObject(json) && isObject(json.error) && !Array.isArray(json.choices)) {
      // Gateways such as OpenRouter report upstream failures as HTTP 200 with an error object.
      const status = typeof json.error.code === "number" ? json.error.code : undefined;
      const detail = typeof json.error.message === "string" ? json.error.message.slice(0, ERROR_BODY_PREVIEW_CHARS) : "no message";
      return {
        ok: false,
        retryable: status !== undefined && RETRYABLE_STATUS.has(status),
        retryAfter: response.headers.get("retry-after"),
        error: new ModelError(status === undefined ? "model_error_payload" : `model_http_${status}`, `Model endpoint returned an error: ${detail}`, status),
      };
    }
    return { ok: true, json };
  }

  #parse(json: unknown, request: ChatRequest, retries: number): ChatResponse {
    const choice = isObject(json) && Array.isArray(json.choices) ? json.choices[0] : undefined;
    if (!isObject(json) || !isObject(choice) || !isObject(choice.message)) {
      throw new ModelError("model_bad_response", "Model response has no choices[0].message");
    }
    const wire = choice.message;
    const rawContent = readContent(wire.content);
    const { content, reasoning: inlineReasoning } = splitInlineReasoning(rawContent);
    const toolCalls = parseToolCalls(wire.tool_calls);
    const reasoningRaw = wire.reasoning_content ?? wire.reasoning ?? inlineReasoning;
    const message: ChatResponse["message"] = { role: "assistant", content, toolCalls };
    if (typeof reasoningRaw === "string" && reasoningRaw !== "") message.reasoning = reasoningRaw;

    return {
      id: typeof json.id === "string" ? json.id : undefined,
      model: typeof json.model === "string" && json.model !== "" ? json.model : this.#config.model,
      message,
      finishReason: typeof choice.finish_reason === "string" ? choice.finish_reason : toolCalls.length > 0 ? "tool_calls" : "stop",
      usage: parseUsage(json.usage, request, rawContent, toolCalls),
      retries,
    };
  }
}
