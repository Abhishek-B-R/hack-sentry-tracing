/** One test per defect found while auditing the repository, so none of them can come back quietly. */
import assert from "node:assert/strict";
import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { createSession } from "../src/agent.ts";
import { renderReport, runBench, runWarnings } from "../src/bench.ts";
import { ConfigError, loadConfig } from "../src/config.ts";
import { buildDataset } from "../src/data.ts";
import { OpenAICompatibleClient } from "../src/model/openaiCompatible.ts";
import { ModelError } from "../src/model/types.ts";
import type { ChatMessage, ModelClient } from "../src/model/types.ts";
import { AmountParseError, parseAmountINR } from "../src/money.ts";
import type { Runtime } from "../src/runtime.ts";
import { createApp } from "../src/server.ts";
import { checkAnswer, TASKS } from "../src/tasks.ts";
import { validateArgs } from "../src/tools/validate.ts";
import { DEFAULT_CAPTURE, initSentry, redactErrorEvent, scaleLedgerToTokens, toolSpanEnd } from "../src/tracing.ts";
import { dataset, makeAgent, ScriptedModel } from "./helpers.ts";

function clientFor(respond: (body: Record<string, unknown>, attempt: number) => Response): OpenAICompatibleClient {
  let attempt = 0;
  return new OpenAICompatibleClient({
    config: { baseUrl: "https://llm.example/v1", apiKey: undefined, model: "m", provider: "p" },
    timeoutMs: 1_000,
    fetchImpl: (async (_url: unknown, init?: RequestInit) => {
      attempt += 1;
      return respond(JSON.parse(String(init?.body)) as Record<string, unknown>, attempt);
    }) as typeof fetch,
    sleep: async () => undefined,
  });
}

const ask = (messages: ChatMessage[] = [{ role: "user", content: "hi" }]) => ({ messages, tools: [], temperature: 0 });
const reply = (message: Record<string, unknown>): Response => Response.json({ choices: [{ message }], usage: { prompt_tokens: 10, completion_tokens: 5 } });

function runtimeWith(model: ModelClient): Runtime {
  return {
    config: loadConfig({}),
    sentry: { enabled: false, capture: DEFAULT_CAPTURE },
    dataset,
    model,
    agents: { before: makeAgent("before", model), after: makeAgent("after", model) },
    notices: [],
  };
}

async function withServer(model: ModelClient, use: (port: number) => Promise<void>): Promise<void> {
  const server = createApp(runtimeWith(model));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await use((server.address() as AddressInfo).port);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const post = (port: number, body: unknown): Promise<Response> =>
  fetch(`http://127.0.0.1:${port}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("model client", () => {
  it("retries when the connection drops while the body is being read", async () => {
    const client = clientFor((_body, attempt) =>
      attempt === 1 ? new Response(new ReadableStream({ start: (controller) => controller.error(new TypeError("terminated")) })) : reply({ content: "ok" }),
    );
    const response = await client.chat(ask());
    assert.equal(response.message.content, "ok");
    assert.equal(response.retries, 1);
  });

  it("treats HTTP 200 with an error object as the error it is", async () => {
    const recovered = await clientFor((_body, attempt) =>
      attempt === 1 ? Response.json({ error: { code: 429, message: "upstream busy" } }) : reply({ content: "ok" }),
    ).chat(ask());
    assert.equal(recovered.retries, 1);

    await assert.rejects(
      clientFor(() => Response.json({ error: { code: 402, message: "no credit left" } })).chat(ask()),
      (error: unknown) => error instanceof ModelError && error.code === "model_http_402" && /no credit left/.test(error.message) && error.retries === 0,
    );
  });

  it("reports how many retries were spent before giving up", async () => {
    await assert.rejects(
      clientFor(() => new Response("busy", { status: 503 })).chat(ask()),
      (error: unknown) => error instanceof ModelError && error.retries === 3,
    );
  });

  it("generates tool call ids that are unique across responses", async () => {
    const client = clientFor(() => reply({ content: null, tool_calls: [{ function: { name: "calculate", arguments: "{}" } }] }));
    const first = await client.chat(ask());
    const second = await client.chat(ask());
    assert.notEqual(first.message.toolCalls[0]?.id, second.message.toolCalls[0]?.id);
  });

  it("never replays malformed tool arguments to the endpoint", async () => {
    const sent: unknown[] = [];
    const client = clientFor((body) => {
      sent.push(body.messages);
      return reply({ content: "ok" });
    });
    const toolCalls = ["{bad", "[1]", "", '{"a":1}'].map((args, index) => ({ id: `c${index}`, name: "calculate", arguments: args }));
    await client.chat(ask([{ role: "user", content: "hi" }, { role: "assistant", content: "", toolCalls }]));
    const [messages] = sent as Array<Array<{ tool_calls?: Array<{ function: { arguments: string } }> }>>;
    assert.deepEqual(messages?.[1]?.tool_calls?.map((call) => call.function.arguments), ["{}", "{}", "{}", '{"a":1}']);
  });

  it("keeps inline <think> text out of the answer and reads typed content parts", async () => {
    const thinking = await clientFor(() => reply({ content: "<think>maybe 99?</think>\n\nIt is 12." })).chat(ask());
    assert.equal(thinking.message.content, "It is 12.");
    assert.equal(thinking.message.reasoning, "maybe 99?");
    const parts = await clientFor(() => reply({ content: [{ type: "text", text: "It is " }, { type: "text", text: "12." }] })).chat(ask());
    assert.equal(parts.message.content, "It is 12.");
  });
});

describe("configuration", () => {
  it("does not send OPENAI_API_KEY to the host in LLM_BASE_URL", () => {
    const mixed = loadConfig({ LLM_BASE_URL: "https://api.groq.com/openai/v1", LLM_MODEL: "m", OPENAI_API_KEY: "other-provider-key" });
    assert.equal(mixed.model?.apiKey, undefined);
    const openai = loadConfig({ OPENAI_BASE_URL: "https://api.openai.com/v1", OPENAI_MODEL: "m", OPENAI_API_KEY: "key" });
    assert.equal(openai.model?.apiKey, "key");
  });

  it("rejects an invalid DSN instead of claiming that traces are sent", () => {
    assert.throws(() => initSentry(loadConfig({ SENTRY_DSN: "not-a-dsn" }), {}), ConfigError);
  });
});

describe("rupee parser", () => {
  it("refuses text it only partly understands", () => {
    for (const text of ["12-13 lakh", "1 lakh 50 thousand", "12 dozen", "5 or 6 lakh", "1.2.3"]) {
      assert.throws(() => parseAmountINR(text), AmountParseError, text);
    }
    assert.equal(parseAmountINR("1.2 million"), 1_200_000);
    assert.equal(parseAmountINR("5,000/-"), 5_000);
    assert.equal(parseAmountINR("Rs. 12 lakhs only"), 1_200_000);
    assert.equal(parseAmountINR("₹1,150 per plate"), 1_150);
  });

  it("reads every amount in the dataset as its true value", () => {
    for (const entry of dataset.ledger) {
      assert.equal(parseAmountINR(entry.agreedText), entry.agreedInr);
      assert.equal(parseAmountINR(entry.paidText), entry.paidInr);
    }
  });
});

describe("grading", () => {
  it("never grades a harness message as a correct answer", async () => {
    // 300 guests gives 12 duplicates, and the harness message for running out of steps contains the number 12.
    const crowded = buildDataset({ seed: 2027, guestCount: 300 });
    const task = TASKS.find((candidate) => candidate.id === "duplicates");
    assert.ok(task?.turns[0]);
    assert.equal(task.turns[0].expected(crowded).numbers[0]?.value, 12);
    const model = new ScriptedModel([{ calls: [{ name: "calculate", arguments: '{"expression":"1+1"}' }] }], { repeatLast: true });
    const rows = await runBench({ ...runtimeWith(model), dataset: crowded }, { modes: ["after"], tasks: [task], repeat: 1, delayMs: 0 });
    assert.equal(rows[0]?.stopReason, "max_steps");
    assert.match(rows[0]?.answer ?? "", /12/);
    assert.equal(rows[0]?.correct, false);
  });

  it("understands the ways an answer can deny availability", () => {
    const expectation = TASKS.find((task) => task.id === "venue-check")?.turns[0]?.expected(dataset);
    assert.ok(expectation);
    const numbers = expectation.numbers.map((expected) => expected.value).join(" and ");
    for (const wrong of ["is not currently available", "won\u2019t be free", "isn\u2019t available", "is unavailable, not free", "is already booked, no longer free"]) {
      assert.equal(checkAnswer(`${numbers}. It ${wrong}.`, expectation).correct, false, wrong);
    }
    for (const right of ["is free", "is available", "is free and not already booked"]) {
      assert.equal(checkAnswer(`${numbers}. It ${right}.`, expectation).correct, true, right);
    }
  });
});

describe("tracing", () => {
  it("splits input tokens into parts that add up exactly", () => {
    for (const total of [0, 1, 7, 100, 12_345]) {
      const parts = scaleLedgerToTokens({ system: 1, toolDefinitions: 1, user: 1, assistant: 0, toolResultsCurrent: 1, toolResultsStale: 3 }, total);
      assert.equal(Object.values(parts).reduce((sum, value) => sum + value, 0), total);
      assert.equal(parts.assistant, 0);
      assert.ok(Object.values(parts).every((value) => value >= 0));
    }
  });

  it("keeps error text out of Sentry when content capture is off", () => {
    const outcome = { content: "{}", error: { code: "invalid_date", message: 'Date "private" is not DD-MM-YYYY' }, blockedByLoopGuard: false };
    const attributes = toolSpanEnd(outcome, { content: false, maxAttributeChars: 100 });
    assert.equal(attributes["error.type"], "invalid_date");
    assert.doesNotMatch(JSON.stringify(attributes), /private/);
    const event = redactErrorEvent({ type: undefined, breadcrumbs: [{ message: "private" }], exception: { values: [{ type: "ModelError", value: "private" }] } });
    assert.doesNotMatch(JSON.stringify(event), /private/);
    assert.equal(event.exception?.values?.[0]?.type, "ModelError");
  });
});

describe("web demo server", () => {
  it("answers an odd request path with 404, not 500", async () => {
    await withServer(new ScriptedModel([]), async (port) => {
      const status = await new Promise((resolve, reject) => {
        get({ host: "127.0.0.1", port, path: "//" }, (response) => {
          response.resume();
          resolve(response.statusCode);
        }).on("error", reject);
      });
      assert.equal(status, 404);
    });
  });

  it("numbers a failed turn like any other, and lets it be retried", async () => {
    const model = new ScriptedModel([{ error: new ModelError("model_http_500", "down") }, { text: "back" }]);
    await withServer(model, async (port) => {
      const failed = (await (await post(port, { mode: "after", message: "hi" })).json()) as { turn: number; stopReason: string; sessionId: string };
      assert.equal(failed.stopReason, "model_error");
      assert.equal(failed.turn, 1);
      const retried = (await (await post(port, { mode: "after", message: "hi", sessionId: failed.sessionId })).json()) as { turn: number; answer: string };
      assert.deepEqual([retried.turn, retried.answer], [1, "back"]);
    });
  });

  it("limits concurrent turns without letting rejected requests push out live conversations", async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inner = new ScriptedModel([{ text: "done" }], { repeatLast: true });
    let blocking = false;
    let waiting = 0;
    const model: ModelClient = {
      model: inner.model,
      provider: inner.provider,
      isMock: true,
      chat: async (request) => {
        if (blocking) {
          waiting += 1;
          await gate;
        }
        return inner.chat(request);
      },
    };
    await withServer(model, async (port) => {
      const live = (await (await post(port, { mode: "after", message: "hi" })).json()) as { sessionId: string };
      blocking = true;
      const running = Array.from({ length: 4 }, () => post(port, { mode: "after", message: "hi" }));
      while (waiting < 4) await new Promise((resolve) => setTimeout(resolve, 5));
      // In batches: 250 connections at once overflow the listen queue on macOS and get reset before reaching the server.
      const burst: Response[] = [];
      for (let batch = 0; batch < 5; batch += 1) {
        burst.push(...(await Promise.all(Array.from({ length: 50 }, () => post(port, { mode: "after", message: "hi" })))));
      }
      assert.ok(burst.every((response) => response.status === 429));
      release();
      await Promise.all(running);
      const next = (await (await post(port, { mode: "after", message: "again", sessionId: live.sessionId })).json()) as { sessionId: string; turn: number };
      assert.deepEqual([next.sessionId, next.turn], [live.sessionId, 2]);
    });
  });
});

describe("benchmark report", () => {
  it("labels repeats and warns about runs that should not be quoted", async () => {
    const task = TASKS.find((candidate) => candidate.id === "duplicates");
    assert.ok(task);
    const failing = new ScriptedModel([{ error: new ModelError("model_http_429", "slow down") }], { repeatLast: true });
    const rows = await runBench(runtimeWith(failing), { modes: ["before", "after"], tasks: [task], repeat: 2, delayMs: 0 });
    assert.match(renderReport(rows, ["before", "after"], true), /^\| task \| run \| turn /m);
    assert.match(runWarnings(rows).join(" "), /4 of 4 turns ended because a model request failed/);
    const fine = rows.map((row) => ({ ...row, stopReason: "final_answer" }));
    assert.deepEqual(runWarnings(fine), []);
    assert.match(runWarnings(fine.map((row) => ({ ...row, usageEstimated: true }))).join(" "), /did not report token usage for 4 of 4/);
  });
});

describe("argument validation", () => {
  it("reports names inherited from Object.prototype as unknown arguments", () => {
    const schema = { type: "object", properties: { date: { type: "string" } }, required: [], additionalProperties: false } as const;
    assert.deepEqual(validateArgs(schema, { constructor: "x" }), ['unknown argument "constructor" (allowed: date)']);
  });
});

describe("agent loop", () => {
  it("keeps going after malformed tool arguments", async () => {
    const agent = makeAgent("after", new ScriptedModel([{ calls: [{ name: "count_guests", arguments: "{oops" }] }, { text: "recovered" }]));
    const result = await agent.runTurn(createSession("after"), "hi");
    assert.equal(result.stopReason, "final_answer");
    assert.equal(result.toolErrors, 1);
  });
});
