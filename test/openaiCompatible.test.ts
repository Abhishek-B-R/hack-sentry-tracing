import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inferProvider, loadConfig, ConfigError } from "../src/config.ts";
import { OpenAICompatibleClient } from "../src/model/openaiCompatible.ts";
import { ModelError } from "../src/model/types.ts";
import type { ChatRequest } from "../src/model/types.ts";

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function fakeFetch(responses: Array<Response | Error>): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    const next = responses[calls.length - 1];
    if (!next) throw new Error("fakeFetch ran out of responses");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const completion = (message: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "chatcmpl-1",
  model: "llama-3.3-70b-versatile",
  choices: [{ index: 0, message: { role: "assistant", ...message }, finish_reason: "stop" }],
  usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
  ...extra,
});

const request: ChatRequest = {
  messages: [
    { role: "system", content: "rules" },
    { role: "user", content: "hi" },
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "calculate", arguments: '{"expression":"1+1"}' }] },
    { role: "tool", toolCallId: "c1", name: "calculate", content: '{"result":2}' },
  ],
  tools: [{ name: "calculate", description: "math", parameters: { type: "object", properties: { expression: { type: "string" } }, required: ["expression"], additionalProperties: false } }],
  temperature: 0,
};

function client(responses: Array<Response | Error>, options: { apiKey?: string | undefined } = { apiKey: "sk-test" }) {
  const { apiKey } = options;
  const { fetchImpl, calls } = fakeFetch(responses);
  const sleeps: number[] = [];
  const instance = new OpenAICompatibleClient({
    config: { baseUrl: "https://llm.example/v1", apiKey, model: "llama-3.3-70b", provider: "example" },
    timeoutMs: 5_000,
    fetchImpl,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { instance, calls, sleeps };
}

describe("OpenAICompatibleClient", () => {
  it("sends a Chat Completions request in wire format", async () => {
    const { instance, calls } = client([json(completion({ content: "hello" }))]);
    await instance.chat(request);
    const call = calls[0];
    assert.ok(call);
    assert.equal(call.url, "https://llm.example/v1/chat/completions");
    assert.equal(call.headers.authorization, "Bearer sk-test");
    assert.equal(call.body.model, "llama-3.3-70b");
    assert.deepEqual(call.body.messages, [
      { role: "system", content: "rules" },
      { role: "user", content: "hi" },
      { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "calculate", arguments: '{"expression":"1+1"}' } }] },
      { role: "tool", tool_call_id: "c1", content: '{"result":2}' },
    ]);
    assert.deepEqual((call.body.tools as Array<{ type: string; function: { name: string } }>).map((tool) => [tool.type, tool.function.name]), [["function", "calculate"]]);
    assert.equal("max_tokens" in call.body, false);
  });

  it("omits the authorization header when there is no key (local endpoints)", async () => {
    const { instance, calls } = client([json(completion({ content: "hello" }))], { apiKey: undefined });
    await instance.chat(request);
    assert.equal(calls[0]?.headers.authorization, undefined);
  });

  it("parses text, usage, the responding model and detail token counts", async () => {
    const body = completion(
      { content: "hello", reasoning_content: "thinking" },
      { usage: { prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 100 }, completion_tokens_details: { reasoning_tokens: 12 } } },
    );
    const response = await client([json(body)]).instance.chat(request);
    assert.equal(response.message.content, "hello");
    assert.equal(response.message.reasoning, "thinking");
    assert.equal(response.model, "llama-3.3-70b-versatile");
    assert.equal(response.id, "chatcmpl-1");
    assert.deepEqual(response.usage, { inputTokens: 120, outputTokens: 30, cachedInputTokens: 100, reasoningTokens: 12, estimated: false });
    assert.equal(response.retries, 0);
  });

  it("clamps cached and reasoning counts so they never exceed the totals", async () => {
    const body = completion({ content: "x" }, { usage: { prompt_tokens: 10, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 90 }, completion_tokens_details: { reasoning_tokens: 50 } } });
    const response = await client([json(body)]).instance.chat(request);
    assert.equal(response.usage.cachedInputTokens, 10);
    assert.equal(response.usage.reasoningTokens, 5);
  });

  it("parses tool calls, including object arguments and missing ids", async () => {
    const body = completion({
      content: null,
      tool_calls: [
        { id: "call_a", type: "function", function: { name: "calculate", arguments: '{"expression":"2*3"}' } },
        { type: "function", function: { name: "count_guests", arguments: { event: "wedding" } } },
        { id: "broken", type: "function", function: {} },
      ],
    });
    const response = await client([json(body)]).instance.chat(request);
    const generatedId = response.message.toolCalls[1]?.id ?? "";
    assert.match(generatedId, /^call_.+/);
    assert.deepEqual(response.message.toolCalls, [
      { id: "call_a", name: "calculate", arguments: '{"expression":"2*3"}' },
      { id: generatedId, name: "count_guests", arguments: '{"event":"wedding"}' },
    ]);
    assert.equal(response.message.content, "");
  });

  it("estimates usage when the endpoint reports none, and says so", async () => {
    const body = completion({ content: "hello there" });
    delete body.usage;
    const response = await client([json(body)]).instance.chat(request);
    assert.equal(response.usage.estimated, true);
    assert.ok(response.usage.inputTokens > 0);
    assert.equal(response.usage.outputTokens, 3);
  });

  it("retries 429 honouring Retry-After, then succeeds", async () => {
    const { instance, calls, sleeps } = client([json({ error: "slow down" }, 429, { "retry-after": "2" }), json({ error: "busy" }, 503), json(completion({ content: "ok" }))]);
    const response = await instance.chat(request);
    assert.equal(response.retries, 2);
    assert.equal(calls.length, 3);
    assert.equal(sleeps[0], 2_000);
    assert.ok((sleeps[1] ?? 0) >= 2_000 && (sleeps[1] ?? 0) < 2_300, "second wait is exponential backoff with jitter");
  });

  it("retries network errors and gives up after the retry budget", async () => {
    const { instance, calls } = client(Array.from({ length: 4 }, () => new TypeError("fetch failed")));
    await assert.rejects(instance.chat(request), (error: unknown) => error instanceof ModelError && error.code === "model_network_error");
    assert.equal(calls.length, 4);
  });

  it("does not retry client errors, and surfaces the provider's message without the key", async () => {
    const { instance, calls } = client([json({ error: { message: "context length exceeded" } }, 400)]);
    await assert.rejects(instance.chat(request), (error: unknown) => {
      assert.ok(error instanceof ModelError);
      assert.equal(error.code, "model_http_400");
      assert.equal(error.status, 400);
      assert.match(error.message, /context length exceeded/);
      assert.doesNotMatch(error.message, /sk-test/);
      return true;
    });
    assert.equal(calls.length, 1);
  });

  it("reports a timeout as its own error code", async () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    const { instance } = client(Array.from({ length: 4 }, () => timeout));
    await assert.rejects(instance.chat(request), (error: unknown) => error instanceof ModelError && error.code === "model_timeout");
  });

  it("rejects bodies that are not a chat completion", async () => {
    await assert.rejects(client([new Response("<html>gateway</html>", { status: 200 })]).instance.chat(request), /not JSON/);
    await assert.rejects(client([json({ choices: [] })]).instance.chat(request), /no choices/);
  });
});

describe("configuration", () => {
  it("falls back to the mock model when the endpoint or model is missing", () => {
    assert.equal(loadConfig({}).model, undefined);
    assert.match(loadConfig({}).mockReason ?? "", /LLM_BASE_URL and LLM_MODEL not set/);
    assert.match(loadConfig({ LLM_BASE_URL: "https://x.example/v1" }).mockReason ?? "", /LLM_MODEL not set/);
    assert.equal(loadConfig({}).sentryDsn, undefined);
  });

  it("reads a model without a key (local) and trims trailing slashes", () => {
    const config = loadConfig({ LLM_BASE_URL: "http://localhost:11434/v1/", LLM_MODEL: "qwen3:8b", SENTRY_DSN: "  https://k@o1.ingest.sentry.io/2 " });
    assert.deepEqual(config.model, { baseUrl: "http://localhost:11434/v1", apiKey: undefined, model: "qwen3:8b", provider: "local" });
    assert.equal(config.sentryDsn, "https://k@o1.ingest.sentry.io/2");
  });

  it("lets USE_MOCK_MODEL override a configured model", () => {
    assert.equal(loadConfig({ LLM_BASE_URL: "https://x.example/v1", LLM_MODEL: "m", USE_MOCK_MODEL: "1" }).model, undefined);
  });

  it("rejects malformed values with a message that names the variable", () => {
    assert.throws(() => loadConfig({ LLM_BASE_URL: "not a url", LLM_MODEL: "m" }), ConfigError);
    assert.throws(() => loadConfig({ LLM_BASE_URL: "ftp://x.example", LLM_MODEL: "m" }), /http\(s\)/);
    assert.throws(() => loadConfig({ GUEST_COUNT: "many" }), /GUEST_COUNT/);
    assert.throws(() => loadConfig({ PORT: "70000" }), /PORT/);
    assert.throws(() => loadConfig({ LLM_PRICE_INPUT_PER_MTOK: "0.5" }), /both/);
    assert.throws(() => loadConfig({ LLM_PRICE_INPUT_PER_MTOK: "-1", LLM_PRICE_OUTPUT_PER_MTOK: "1" }), /non-negative/);
  });

  it("reads prices and infers providers from the host", () => {
    assert.deepEqual(loadConfig({ LLM_PRICE_INPUT_PER_MTOK: "0.59", LLM_PRICE_OUTPUT_PER_MTOK: "0.79" }).prices, { inputPerMTok: 0.59, outputPerMTok: 0.79 });
    assert.equal(inferProvider("https://openrouter.ai/api/v1"), "openrouter");
    assert.equal(inferProvider("https://api.groq.com/openai/v1"), "groq");
    assert.equal(inferProvider("http://127.0.0.1:8000/v1"), "local");
    assert.equal(inferProvider("https://notgroq.com.evil.example/v1"), "openai_compatible");
  });
});
