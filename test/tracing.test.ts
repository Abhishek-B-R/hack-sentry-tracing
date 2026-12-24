import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import * as Sentry from "@sentry/node";
import { MockModelClient } from "../src/model/mock.ts";
import { OpenAICompatibleClient } from "../src/model/openaiCompatible.ts";
import { createSession } from "../src/agent.ts";
import type { ChatMessage, ToolSchema } from "../src/model/types.ts";
import { checkAnswer, describeExpectation, TASKS } from "../src/tasks.ts";
import { contextLedgerChars, messagesAttribute, scaleLedgerToTokens, toSentryMessages, tracesSampler, truncateText } from "../src/tracing.ts";
import type { SentryMessage } from "../src/tracing.ts";
import { dataset, makeAgent, ScriptedModel } from "./helpers.ts";

/* Sentry runs for real here, with a transport that keeps the envelopes in memory instead of sending them. */

interface CapturedSpan {
  name: string;
  status: string;
  trace_id: string;
  span_id: string;
  parent_span_id?: string;
  is_segment: boolean;
  attributes: Record<string, { value: unknown }>;
}

const envelopes: string[] = [];

function capturedSpans(): CapturedSpan[] {
  const spans: CapturedSpan[] = [];
  for (const envelope of envelopes) {
    for (const line of envelope.split("\n")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { items?: unknown }).items)) {
        spans.push(...((parsed as { items: CapturedSpan[] }).items));
      }
    }
  }
  return spans;
}

const attr = (span: CapturedSpan, key: string): unknown => span.attributes[key]?.value;

async function collect(run: () => Promise<void>): Promise<CapturedSpan[]> {
  envelopes.length = 0;
  await run();
  await Sentry.flush(2_000);
  return capturedSpans();
}

before(() => {
  Sentry.init({
    dsn: "https://public@o0.ingest.sentry.io/0",
    tracesSampler,
    tracePropagationTargets: [],
    transport: () =>
      Sentry.createTransport({ recordDroppedEvent: () => undefined }, async (request) => {
        envelopes.push(typeof request.body === "string" ? request.body : Buffer.from(request.body).toString("utf8"));
        return { statusCode: 200 };
      }),
  });
});

describe("spans sent to Sentry", () => {
  it("one turn becomes an invoke_agent span with chat and execute_tool children", async () => {
    const task = TASKS.find((candidate) => candidate.id === "catering-cost");
    assert.ok(task?.turns[0]);
    const turn = task.turns[0];
    const session = createSession("after", { id: "conv_test-shape", userId: "tester" });
    const spans = await collect(async () => {
      const expectation = turn.expected(dataset);
      await makeAgent("after").runTurn(session, turn.prompt, {
        evaluate: (answer) => ({ taskId: task.id, correct: checkAnswer(answer, expectation).correct, expected: describeExpectation(expectation), detail: "checked" }),
      });
    });

    const agentSpans = spans.filter((span) => attr(span, "sentry.op") === "gen_ai.invoke_agent");
    assert.equal(agentSpans.length, 1);
    const agent = agentSpans[0];
    assert.ok(agent);
    assert.equal(agent.name, "invoke_agent shaadi-desk-v2");
    assert.equal(agent.is_segment, true);
    assert.equal(attr(agent, "gen_ai.operation.name"), "invoke_agent");
    assert.equal(attr(agent, "gen_ai.agent.name"), "shaadi-desk-v2");
    assert.equal(attr(agent, "agent.stop_reason"), "final_answer");
    assert.equal(attr(agent, "eval.task_id"), "catering-cost");
    assert.equal(attr(agent, "eval.correct"), true);
    assert.equal(attr(agent, "user.id"), "tester");
    assert.match(String(attr(agent, "gen_ai.input.messages")), /Annapurna Caterers/);
    assert.match(String(attr(agent, "gen_ai.output.messages")), /"role":"assistant"/);

    const chats = spans.filter((span) => attr(span, "sentry.op") === "gen_ai.chat");
    const tools = spans.filter((span) => attr(span, "sentry.op") === "gen_ai.execute_tool");
    assert.equal(chats.length, 4);
    assert.equal(tools.length, 3);
    assert.equal(attr(agent, "agent.model_calls"), 4);
    assert.equal(attr(agent, "agent.tool_calls"), 3);

    for (const span of [...chats, ...tools]) {
      assert.equal(span.parent_span_id, agent.span_id, "model and tool spans are siblings under the agent span");
      assert.equal(span.trace_id, agent.trace_id);
      assert.equal(attr(span, "gen_ai.conversation.id"), "conv_test-shape");
      assert.equal(attr(span, "gen_ai.agent.name"), "shaadi-desk-v2");
    }
    assert.equal(attr(agent, "gen_ai.conversation.id"), "conv_test-shape");

    const firstChat = chats.find((span) => attr(span, "agent.step") === 1);
    assert.ok(firstChat);
    assert.equal(firstChat.name, "chat mock-scripted");
    assert.equal(attr(firstChat, "gen_ai.operation.name"), "chat");
    assert.equal(attr(firstChat, "gen_ai.request.model"), "mock-scripted");
    assert.equal(attr(firstChat, "gen_ai.response.model"), "mock-scripted");
    assert.equal(attr(firstChat, "gen_ai.provider.name"), "mock");
    assert.equal(typeof attr(firstChat, "gen_ai.usage.input_tokens"), "number");
    assert.equal(typeof attr(firstChat, "gen_ai.usage.output_tokens"), "number");
    assert.equal(
      attr(firstChat, "gen_ai.usage.total_tokens"),
      Number(attr(firstChat, "gen_ai.usage.input_tokens")) + Number(attr(firstChat, "gen_ai.usage.output_tokens")),
    );
    assert.match(String(attr(firstChat, "gen_ai.system_instructions")), /Shaadi Desk/);
    const input = JSON.parse(String(attr(firstChat, "gen_ai.input.messages"))) as SentryMessage[];
    assert.deepEqual(input.map((message) => message.role), ["user"], "the system prompt is not repeated inside the input messages");
    const output = JSON.parse(String(attr(firstChat, "gen_ai.output.messages"))) as SentryMessage[];
    assert.equal(output[0]?.parts[0]?.type, "tool_call");
    assert.ok(JSON.parse(String(attr(firstChat, "gen_ai.tool.definitions"))).length >= 6);
    assert.equal(typeof attr(firstChat, "agent.context.size.tool_definitions"), "number");

    const calculate = tools.find((span) => attr(span, "gen_ai.tool.name") === "calculate");
    assert.ok(calculate);
    assert.equal(calculate.name, "execute_tool calculate");
    assert.equal(calculate.status, "ok");
    assert.equal(attr(calculate, "gen_ai.operation.name"), "execute_tool");
    assert.match(String(attr(calculate, "gen_ai.tool.call.arguments")), /expression/);
    assert.match(String(attr(calculate, "gen_ai.tool.call.result")), /"result":\d+/);
    assert.equal(attr(calculate, "agent.tool.result_chars"), String(attr(calculate, "gen_ai.tool.call.result")).length);
  });

  it("a failing tool call is an error span that records the real reason and what the model saw", async () => {
    const task = TASKS.find((candidate) => candidate.id === "venue-check");
    assert.ok(task?.turns[0]);
    const prompt = task.turns[0].prompt;
    const spans = await collect(async () => {
      await makeAgent("before").runTurn(createSession("before", { id: "conv_test-errors" }), prompt);
    });
    const availability = spans
      .filter((span) => attr(span, "gen_ai.tool.name") === "check_venue_availability")
      .sort((a, b) => Number(attr(a, "agent.tool.attempt")) - Number(attr(b, "agent.tool.attempt")));
    assert.equal(availability.length, 4);
    assert.deepEqual(availability.map((span) => span.status), ["error", "error", "error", "ok"]);
    const first = availability[0];
    const second = availability[1];
    assert.ok(first && second);
    assert.equal(attr(first, "error.type"), "invalid_date");
    assert.match(String(attr(first, "agent.tool.error_message")), /not DD-MM-YYYY/);
    assert.equal(attr(first, "gen_ai.tool.call.result"), '{"error":"Tool call failed"}');
    assert.equal(attr(first, "agent.tool.repeat_of_failed_call"), false);
    assert.deepEqual(availability.map((span) => attr(span, "agent.tool.attempt")), [1, 2, 3, 4]);
    assert.equal(attr(second, "gen_ai.agent.name"), "shaadi-desk-v1");
    const agent = spans.find((span) => attr(span, "sentry.op") === "gen_ai.invoke_agent");
    assert.equal(attr(agent as CapturedSpan, "agent.tool_errors"), 3);
  });

  it("a run that does not reach an answer is an error span with the stop reason", async () => {
    const bad = { calls: [{ name: "check_venue_availability", arguments: '{"venue":"V1","date":"someday"}' }] };
    const spans = await collect(async () => {
      await makeAgent("after", new ScriptedModel([bad], { repeatLast: true })).runTurn(createSession("after"), "check");
    });
    const agent = spans.find((span) => attr(span, "sentry.op") === "gen_ai.invoke_agent");
    assert.ok(agent);
    assert.equal(agent.status, "error");
    assert.equal(attr(agent, "error.type"), "loop_guard");
    const blocked = spans.filter((span) => attr(span, "agent.tool.blocked_by_loop_guard") === true);
    assert.equal(blocked.length, 2);
    assert.ok(blocked.every((span) => attr(span, "agent.tool.repeat_of_failed_call") === true));
  });

  it("turns of one conversation share a conversation id but not a trace", async () => {
    const task = TASKS.find((candidate) => candidate.id === "hotel-rooms");
    assert.ok(task);
    const session = createSession("before", { id: "conv_test-multi" });
    const agent = makeAgent("before");
    const spans = await collect(async () => {
      for (const turn of task.turns) await agent.runTurn(session, turn.prompt);
    });
    const roots = spans.filter((span) => attr(span, "sentry.op") === "gen_ai.invoke_agent");
    assert.equal(roots.length, 3);
    assert.equal(new Set(roots.map((span) => span.trace_id)).size, 3);
    assert.ok(roots.every((span) => attr(span, "gen_ai.conversation.id") === "conv_test-multi"));
    assert.deepEqual(roots.map((span) => attr(span, "agent.turn")).sort(), [1, 2, 3]);

    const lastTurnChats = spans.filter((span) => attr(span, "sentry.op") === "gen_ai.chat" && attr(span, "agent.turn") === 3);
    assert.ok(lastTurnChats.length > 0);
    assert.ok(lastTurnChats.every((span) => Number(attr(span, "agent.context.size.tool_results_stale")) > 1_000), "v1 re-sends the turn 1 guest dump on turn 3");
  });

  it("keeps content out of spans when capture is off", async () => {
    const { Agent } = await import("../src/agent.ts");
    const { MockModelClient } = await import("../src/model/mock.ts");
    const agent = new Agent({
      mode: "after",
      model: new MockModelClient(),
      dataset,
      config: { maxSteps: 12, temperature: 0, prices: { inputPerMTok: 0.5, outputPerMTok: 1.5 } },
      capture: { content: false, maxAttributeChars: 20_000 },
    });
    const prompt = TASKS[0]?.turns[0]?.prompt;
    assert.ok(prompt);
    const spans = await collect(async () => {
      await agent.runTurn(createSession("after"), prompt);
    });
    assert.ok(spans.length >= 3);
    for (const span of spans) {
      for (const key of ["gen_ai.input.messages", "gen_ai.output.messages", "gen_ai.system_instructions", "gen_ai.tool.call.arguments", "gen_ai.tool.call.result", "gen_ai.tool.definitions"]) {
        assert.equal(attr(span, key), undefined, `${key} on ${span.name}`);
      }
    }
    const chat = spans.find((span) => attr(span, "sentry.op") === "gen_ai.chat");
    assert.ok(chat);
    assert.equal(typeof attr(chat, "gen_ai.usage.input_tokens"), "number", "token counts are still sent");
    const expectedCost = (Number(attr(chat, "gen_ai.usage.input_tokens")) * 0.5 + Number(attr(chat, "gen_ai.usage.output_tokens")) * 1.5) / 1_000_000;
    assert.ok(Math.abs(Number(attr(chat, "gen_ai.cost.total_tokens")) - expectedCost) < 1e-12, "configured prices become an explicit cost");
  });
});

describe("message conversion", () => {
  const messages: ChatMessage[] = [
    { role: "system", content: "rules" },
    { role: "user", content: "How many?" },
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "count_guests", arguments: '{"event":"wedding"}' }], reasoning: "need a count" },
    { role: "tool", toolCallId: "c1", name: "count_guests", content: '{"total":167}' },
    { role: "assistant", content: "167 guests.", toolCalls: [] },
  ];

  it("maps to the {role, parts} shape with linked tool call ids", () => {
    assert.deepEqual(toSentryMessages(messages), [
      { role: "user", parts: [{ type: "text", content: "How many?" }] },
      { role: "assistant", parts: [{ type: "reasoning", content: "need a count" }, { type: "tool_call", id: "c1", name: "count_guests", arguments: { event: "wedding" } }] },
      { role: "tool", parts: [{ type: "tool_call_response", id: "c1", name: "count_guests", content: '{"total":167}' }] },
      { role: "assistant", parts: [{ type: "text", content: "167 guests." }] },
    ]);
  });

  it("keeps unparseable tool arguments as raw text", () => {
    const converted = toSentryMessages([{ role: "assistant", content: "", toolCalls: [{ id: "c", name: "t", arguments: "{oops" }] }]);
    assert.deepEqual(converted[0]?.parts[0], { type: "tool_call", id: "c", name: "t", arguments: "{oops" });
  });

  it("caps oversized attributes, stays valid JSON and keeps the first user message", () => {
    const big: SentryMessage[] = [
      { role: "user", parts: [{ type: "text", content: "the very first question" }] },
      ...Array.from({ length: 30 }, (_, index): SentryMessage => ({ role: "tool", parts: [{ type: "tool_call_response", id: `c${index}`, name: "search_guests", content: "x".repeat(8_000) }] })),
    ];
    const capped = messagesAttribute(big, 20_000);
    assert.equal(capped.truncated, true);
    assert.ok(capped.json.length <= 20_000);
    const parsed = JSON.parse(capped.json) as SentryMessage[];
    assert.deepEqual(parsed[0], big[0]);
    assert.equal(messagesAttribute(big.slice(0, 2), 20_000).truncated, false);
  });

  it("stays under a small cap even when the first user message is long and full of characters JSON escapes", () => {
    const messages: SentryMessage[] = [
      { role: "user", parts: [{ type: "text", content: '"\\'.repeat(3_000) }] },
      ...Array.from({ length: 12 }, (_, index): SentryMessage => ({ role: "tool", parts: [{ type: "tool_call_response", id: `c${index}`, name: "search_guests", content: "y".repeat(5_000) }] })),
    ];
    for (const cap of [400, 500, 800, 2_000]) {
      const capped = messagesAttribute(messages, cap);
      assert.ok(capped.json.length <= cap, `cap ${cap}: got ${capped.json.length}`);
      JSON.parse(capped.json);
    }
  });

  it("truncateText says how much was cut", () => {
    assert.equal(truncateText("short", 10), "short");
    assert.match(truncateText("a".repeat(50), 10), /^a{10} \.\.\.\[40 more chars not sent to Sentry\]$/);
  });
});

describe("context ledger", () => {
  it("separates this turn's tool results from earlier turns'", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "s".repeat(100) },
      { role: "user", content: "u".repeat(40) },
      { role: "assistant", content: "", toolCalls: [{ id: "a", name: "tool", arguments: "{}" }] },
      { role: "tool", toolCallId: "a", name: "tool", content: "o".repeat(600) },
      { role: "assistant", content: "a".repeat(54), toolCalls: [] },
      { role: "user", content: "u".repeat(60) },
      { role: "assistant", content: "", toolCalls: [{ id: "b", name: "tool", arguments: "{}" }] },
      { role: "tool", toolCallId: "b", name: "tool", content: "n".repeat(200) },
    ];
    const chars = contextLedgerChars(messages, []);
    assert.deepEqual(chars, { system: 100, toolDefinitions: 0, user: 100, assistant: 66, toolResultsCurrent: 200, toolResultsStale: 600 });
    const tokens = scaleLedgerToTokens(chars, 533);
    assert.equal(tokens.toolResultsStale, 300);
    assert.equal(tokens.system, 50);
    assert.deepEqual(scaleLedgerToTokens({ system: 0, toolDefinitions: 0, user: 0, assistant: 0, toolResultsCurrent: 0, toolResultsStale: 0 }, 10).system, 0);
  });
});

describe("trace sampling", () => {
  const inherit = (fallback: number): number => fallback;
  it("always keeps agent runs and chat requests, and skips the demo page's own files", () => {
    assert.equal(tracesSampler({ attributes: { "gen_ai.operation.name": "invoke_agent" }, inheritOrSampleWith: () => 0 }), 1);
    assert.equal(tracesSampler({ attributes: { "sentry.op": "http.server", "url.path": "/api/chat" }, inheritOrSampleWith: () => 0 }), 1);
    assert.equal(tracesSampler({ attributes: { "sentry.op": "http.server", "url.path": "/app.js" }, inheritOrSampleWith: inherit }), 0);
    assert.equal(tracesSampler({ attributes: { "sentry.op": "http.client" }, inheritOrSampleWith: inherit }), 1);
    assert.equal(tracesSampler({ inheritOrSampleWith: () => 0.25 }), 0.25);
  });
});

describe("real HTTP path to an OpenAI-compatible endpoint", () => {
  /* A local server that speaks Chat Completions and answers with the scripted mock policy. */
  interface WireMessage {
    role: string;
    content: string | null;
    tool_call_id?: string;
    tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
  }

  it("runs a task over the wire, nests the HTTP span under the chat span, and sends no trace headers to the provider", async () => {
    const mock = new MockModelClient();
    const seenHeaders: IncomingHttpHeaders[] = [];
    const llm = createServer((request, response) => {
      seenHeaders.push(request.headers);
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages: WireMessage[]; tools: Array<{ function: ToolSchema }> };
        const names = new Map<string, string>();
        const messages = body.messages.map((message): ChatMessage => {
          if (message.role === "assistant") {
            const toolCalls = (message.tool_calls ?? []).map((call) => ({ id: call.id, name: call.function.name, arguments: call.function.arguments }));
            for (const call of toolCalls) names.set(call.id, call.name);
            return { role: "assistant", content: message.content ?? "", toolCalls };
          }
          if (message.role === "tool") {
            const id = message.tool_call_id ?? "";
            return { role: "tool", toolCallId: id, name: names.get(id) ?? "", content: message.content ?? "" };
          }
          return { role: message.role === "system" ? "system" : "user", content: message.content ?? "" };
        });
        void mock.chat({ messages, tools: body.tools.map((tool) => tool.function), temperature: 0 }).then((reply) => {
          const message = {
            role: "assistant",
            content: reply.message.content || null,
            tool_calls: reply.message.toolCalls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } })),
          };
          response.writeHead(200, { "content-type": "application/json" });
          response.end(
            JSON.stringify({
              id: reply.id,
              model: "wire-model-0613",
              choices: [{ index: 0, message, finish_reason: reply.finishReason }],
              usage: { prompt_tokens: reply.usage.inputTokens, completion_tokens: reply.usage.outputTokens },
            }),
          );
        });
      });
    });
    await new Promise<void>((resolve) => llm.listen(0, "127.0.0.1", resolve));
    try {
      const port = (llm.address() as AddressInfo).port;
      const client = new OpenAICompatibleClient({
        config: { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: "sk-wire-test", model: "wire-model", provider: "local" },
        timeoutMs: 5_000,
      });
      const task = TASKS.find((candidate) => candidate.id === "cheapest-caterer");
      assert.ok(task?.turns[0]);
      const turn = task.turns[0];
      let answer = "";
      const spans = await collect(async () => {
        const result = await makeAgent("after", client).runTurn(createSession("after", { id: "conv_test-wire" }), turn.prompt);
        answer = result.answer;
        assert.equal(result.usageEstimated, false);
        assert.equal(result.stopReason, "final_answer");
      });
      assert.ok(checkAnswer(answer, turn.expected(dataset)).correct, answer);

      assert.ok(seenHeaders.length >= 3);
      for (const headers of seenHeaders) {
        assert.equal(headers.authorization, "Bearer sk-wire-test");
        assert.equal(headers["sentry-trace"], undefined, "no trace header leaves for the model provider");
        assert.equal(headers.baggage, undefined);
      }

      const chats = spans.filter((span) => attr(span, "sentry.op") === "gen_ai.chat");
      assert.ok(chats.length >= 3);
      assert.ok(chats.every((span) => attr(span, "gen_ai.request.model") === "wire-model" && attr(span, "gen_ai.response.model") === "wire-model-0613"));
      assert.ok(chats.every((span) => attr(span, "agent.usage.estimated") === false));
      const httpSpans = spans.filter((span) => attr(span, "sentry.op") === "http.client");
      assert.equal(httpSpans.length, chats.length, "each model call has exactly one HTTP request under it");
      const chatIds = new Set(chats.map((span) => span.span_id));
      assert.ok(httpSpans.every((span) => span.parent_span_id !== undefined && chatIds.has(span.parent_span_id)));
      const parallel = chats.find((span) => attr(span, "agent.response.tool_calls") === 3);
      assert.ok(parallel, "three independent sums are requested in one model step");
    } finally {
      await new Promise((resolve) => llm.close(resolve));
    }
  });
});
