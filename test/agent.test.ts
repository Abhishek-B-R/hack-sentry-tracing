import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSystemPrompt, createSession } from "../src/agent.ts";
import type { ToolStep } from "../src/agent.ts";
import { ModelError } from "../src/model/types.ts";
import { checkAnswer, TASKS } from "../src/tasks.ts";
import { dataset, makeAgent, ScriptedModel } from "./helpers.ts";

/* No Sentry.init() in this file: every test here also proves the agent runs with tracing switched off. */

async function runTask(mode: "before" | "after", taskId: string) {
  const task = TASKS.find((candidate) => candidate.id === taskId);
  assert.ok(task, `task ${taskId} exists`);
  const agent = makeAgent(mode);
  const session = createSession(mode);
  const turns = [];
  for (const turn of task.turns) {
    const result = await agent.runTurn(session, turn.prompt);
    turns.push({ result, check: checkAnswer(result.answer, turn.expected(dataset)) });
  }
  return { session, turns };
}

const toolSteps = (steps: readonly { kind: string }[]): ToolStep[] => steps.filter((step): step is ToolStep => step.kind === "tool");

describe("v2 agent on the mock model", () => {
  for (const task of TASKS) {
    it(`answers "${task.id}" correctly with no tool errors`, async () => {
      const { turns } = await runTask("after", task.id);
      for (const { result, check } of turns) {
        assert.equal(result.stopReason, "final_answer");
        assert.equal(result.toolErrors, 0);
        assert.ok(check.correct, `${check.detail} | answer: ${result.answer}`);
      }
    });
  }
});

describe("v1 agent keeps its bugs", () => {
  it("reports a wrong ledger total with no error anywhere", async () => {
    const { turns } = await runTask("before", "ledger-totals");
    const turn = turns[0];
    assert.ok(turn);
    assert.equal(turn.result.stopReason, "final_answer");
    assert.equal(turn.result.toolErrors, 0);
    assert.equal(turn.check.correct, false);
  });

  it("carries the ledger bug into the budget check", async () => {
    const { turns } = await runTask("before", "budget-check");
    assert.equal(turns[0]?.check.correct, false);
  });

  it("retries the availability call blind, because the model only sees a generic error", async () => {
    const { turns, session } = await runTask("before", "venue-check");
    const turn = turns[0];
    assert.ok(turn);
    const availability = toolSteps(turn.result.steps).filter((step) => step.name === "check_venue_availability");
    assert.equal(availability.length, 4);
    assert.deepEqual(availability.map((step) => step.ok), [false, false, false, true]);
    assert.ok(availability.slice(0, 3).every((step) => step.errorCode === "invalid_date"));
    const failures = session.messages.filter((message) => message.role === "tool" && message.name === "check_venue_availability").slice(0, 3);
    assert.ok(failures.every((message) => message.content === '{"error":"Tool call failed"}'));
    assert.ok(turn.check.correct, "it gets there in the end, after three wasted round trips");
  });

  it("spends several times the input tokens of v2 on a headcount", async () => {
    const before = await runTask("before", "sangeet-headcount");
    const after = await runTask("after", "sangeet-headcount");
    const tokens = (run: typeof before): number => run.turns.reduce((sum, turn) => sum + turn.result.inputTokens, 0);
    assert.ok(tokens(before) > tokens(after) * 3, `${tokens(before)} vs ${tokens(after)}`);
  });

  it("re-sends earlier tool results on later turns, and v2 does not", async () => {
    const stale = async (mode: "before" | "after"): Promise<number> => {
      const { turns } = await runTask(mode, "hotel-rooms");
      const lastTurn = turns.at(-1);
      assert.ok(lastTurn);
      const firstCall = lastTurn.result.steps.find((step) => step.kind === "model");
      assert.ok(firstCall && firstCall.kind === "model");
      return firstCall.contextTokens.toolResultsStale;
    };
    assert.ok((await stale("before")) > 1_000);
    assert.ok((await stale("after")) < 100);
  });
});

describe("system prompts", () => {
  it("v1 inlines the vendor catalog and v2 does not", () => {
    assert.match(buildSystemPrompt("before", dataset), /Annapurna Caterers/);
    assert.doesNotMatch(buildSystemPrompt("after", dataset), /Annapurna Caterers/);
    assert.ok(buildSystemPrompt("before", dataset).length > buildSystemPrompt("after", dataset).length);
  });
});

describe("harness edge cases", () => {
  it("tells the model about an unknown tool and lets it recover (v2)", async () => {
    const model = new ScriptedModel([{ calls: [{ name: "lookup_weather", arguments: "{}" }] }, { text: "Sorry, I cannot do that." }]);
    const session = createSession("after");
    const result = await makeAgent("after", model).runTurn(session, "Will it rain?");
    assert.equal(result.stopReason, "final_answer");
    assert.equal(result.toolErrors, 1);
    assert.equal(toolSteps(result.steps)[0]?.errorCode, "unknown_tool");
    const toolMessage = session.messages.find((message) => message.role === "tool");
    assert.match(toolMessage?.content ?? "", /Available tools: count_guests/);
  });

  it("handles arguments that are not JSON, or not an object", async () => {
    const model = new ScriptedModel([
      { calls: [{ name: "calculate", arguments: "{expression: 2+2" }, { name: "calculate", arguments: "[1,2]" }, { name: "calculate", arguments: '{"expression": 7}' }] },
      { text: "done" },
    ]);
    const result = await makeAgent("after", model).runTurn(createSession("after"), "calc");
    assert.deepEqual(toolSteps(result.steps).map((step) => step.errorCode), ["invalid_json", "invalid_arguments", "invalid_arguments"]);
  });

  it("treats empty arguments as an empty object", async () => {
    const model = new ScriptedModel([{ calls: [{ name: "find_duplicate_guests", arguments: "" }] }, { text: "done" }]);
    const result = await makeAgent("after", model).runTurn(createSession("after"), "dupes");
    assert.equal(result.toolErrors, 0);
  });

  it("v2 loop guard blocks a call that failed twice and then stops the run", async () => {
    const bad = { calls: [{ name: "check_venue_availability", arguments: '{"venue":"V1","date":"someday"}' }] };
    const model = new ScriptedModel([bad], { repeatLast: true });
    const session = createSession("after");
    const result = await makeAgent("after", model).runTurn(session, "check");
    assert.equal(result.stopReason, "loop_guard");
    assert.equal(result.modelCalls, 4);
    assert.deepEqual(toolSteps(result.steps).map((step) => step.errorCode), ["invalid_date", "invalid_date", "repeated_failing_call", "repeated_failing_call"]);
    assert.equal(session.messages.at(-1)?.role, "assistant", "the history ends on an assistant message");
  });

  it("v2 loop guard ignores argument key order", async () => {
    const model = new ScriptedModel(
      [
        { calls: [{ name: "check_venue_availability", arguments: '{"venue":"V1","date":"someday"}' }] },
        { calls: [{ name: "check_venue_availability", arguments: '{"date":"someday","venue":"V1"}' }] },
        { calls: [{ name: "check_venue_availability", arguments: '{ "venue": "V1", "date": "someday" }' }] },
        { text: "I give up." },
      ],
    );
    const result = await makeAgent("after", model).runTurn(createSession("after"), "check");
    assert.equal(toolSteps(result.steps)[2]?.errorCode, "repeated_failing_call");
    assert.equal(result.stopReason, "final_answer");
  });

  it("v1 has no loop guard and runs to the step limit", async () => {
    const bad = { calls: [{ name: "check_venue_availability", arguments: '{"venue_id":"V1","date":"someday"}' }] };
    const result = await makeAgent("before", new ScriptedModel([bad], { repeatLast: true }), { maxSteps: 5 }).runTurn(createSession("before"), "check");
    assert.equal(result.stopReason, "max_steps");
    assert.equal(result.modelCalls, 5);
    assert.equal(result.toolErrors, 5);
    assert.match(result.answer, /ran out of steps/);
  });

  it("rolls the conversation back when the model request fails", async () => {
    const model = new ScriptedModel([{ text: "first answer" }, { error: new ModelError("model_http_500", "Model endpoint returned HTTP 500") }, { text: "second answer" }]);
    const agent = makeAgent("after", model);
    const session = createSession("after");
    await agent.runTurn(session, "one");
    const lengthAfterFirst = session.messages.length;

    const failed = await agent.runTurn(session, "two");
    assert.equal(failed.stopReason, "model_error");
    assert.match(failed.answer, /HTTP 500/);
    assert.equal(session.messages.length, lengthAfterFirst, "the failed turn left no trace in the history");
    assert.equal(session.turns, 1);

    const retried = await agent.runTurn(session, "two");
    assert.equal(retried.answer, "second answer");
    assert.equal(session.turns, 2);
  });

  it("flags an empty model response instead of returning an empty answer", async () => {
    const result = await makeAgent("after", new ScriptedModel([{ text: "   " }])).runTurn(createSession("after"), "hello");
    assert.equal(result.stopReason, "empty_response");
    assert.notEqual(result.answer.trim(), "");
  });

  it("refuses a session from the other mode", async () => {
    await assert.rejects(makeAgent("after").runTurn(createSession("before"), "hi"), /mode/);
  });

  it("v2 replaces large tool results from earlier turns with a stub, v1 sends them again", async () => {
    const bigCall = { calls: [{ name: "search_guests", arguments: '{"limit":50,"fields":["id","name","phone","city"]}' }] };
    const after = new ScriptedModel([bigCall, { text: "listed" }, { text: "ok" }]);
    const afterAgent = makeAgent("after", after);
    const afterSession = createSession("after");
    await afterAgent.runTurn(afterSession, "list guests");
    await afterAgent.runTurn(afterSession, "thanks");
    const resent = after.requests[2]?.messages.find((message) => message.role === "tool");
    assert.match(resent?.content ?? "", /elided/);
    assert.ok((resent?.content.length ?? 0) < 200);
    const stored = afterSession.messages.find((message) => message.role === "tool");
    assert.ok((stored?.content.length ?? 0) > 1_000, "the stored history keeps the full result");

    const before = new ScriptedModel([{ calls: [{ name: "search_guests", arguments: "{}" }] }, { text: "listed" }, { text: "ok" }]);
    const beforeAgent = makeAgent("before", before);
    const beforeSession = createSession("before");
    await beforeAgent.runTurn(beforeSession, "list guests");
    await beforeAgent.runTurn(beforeSession, "thanks");
    const resentBefore = before.requests[2]?.messages.find((message) => message.role === "tool");
    assert.ok((resentBefore?.content.length ?? 0) > 50_000);
  });

  it("v1 pretty-prints tool results and v2 does not", async () => {
    const call = { calls: [{ name: "get_vendor_quotes", arguments: '{"category":"venue"}' }] };
    const contentFor = async (mode: "before" | "after"): Promise<string> => {
      const session = createSession(mode);
      await makeAgent(mode, new ScriptedModel([call, { text: "ok" }])).runTurn(session, "venues");
      return session.messages.find((message) => message.role === "tool")?.content ?? "";
    };
    assert.match(await contentFor("before"), /\n {2}/);
    assert.doesNotMatch(await contentFor("after"), /\n/);
  });
});
