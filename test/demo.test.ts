import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createSession } from "../src/agent.ts";
import { TASKS } from "../src/tasks.ts";
import { makeAgent } from "./helpers.ts";

const hotel = TASKS.find((task) => task.id === "hotel-rooms")!.turns.map((turn) => turn.prompt);

describe("mock model memory", () => {
  it("does not take a figure from an unrelated earlier answer", async () => {
    const agent = makeAgent("after");
    const session = createSession("after");
    await agent.runTurn(session, hotel[0]!);
    const skipped = await agent.runTurn(session, hotel[2]!);
    assert.match(skipped.answer, /do not have the room cost/);
    await agent.runTurn(session, "hello");
    assert.match((await agent.runTurn(session, hotel[1]!)).answer, /^That is \d+ rooms/);
    await agent.runTurn(session, "hello");
    assert.match((await agent.runTurn(session, hotel[2]!)).answer, /4\.5 lakh is enough|over the 4\.5 lakh/);
  });
});

describe("what a span records for the page", () => {
  it("keeps the real tool error apart from what v1 told the model", async () => {
    const agent = makeAgent("before");
    const venue = TASKS.find((task) => task.id === "venue-check")!.turns[0]!.prompt;
    const result = await agent.runTurn(createSession("before"), venue);
    const failed = result.steps.find((step) => step.kind === "tool" && !step.ok);
    assert.ok(failed && failed.kind === "tool");
    assert.match(failed.errorMessage ?? "", /DD-MM-YYYY/);
    assert.doesNotMatch(failed.resultPreview, /DD-MM-YYYY/);
  });
});

describe("static build", () => {
  it("answers in a plain JavaScript runtime with no server, grades samples and labels the mock", async () => {
    execFileSync(process.execPath, ["scripts/build-static.mjs"], { stdio: "pipe" });
    const api = await import(new URL("../dist-static/api.js", import.meta.url).href);
    const info = await api.loadInfo();
    assert.equal(info.isMockModel, true);
    assert.equal(info.inBrowser, true);

    const first = await api.chat({ mode: "after", message: hotel[0] });
    const second = await api.chat({ mode: "after", message: hotel[1], sessionId: first.sessionId });
    assert.equal(second.turn, 2);
    assert.equal(second.check.correct, true);
    assert.equal((await api.chat({ mode: "before", message: "hello" })).check, null);
    // A published real run is shipped as is; without one the build makes a mock run and labels it.
    const published = existsSync("docs/results.json") ? JSON.parse(readFileSync("docs/results.json", "utf8")).meta.isMockModel : true;
    assert.equal(JSON.parse(readFileSync("dist-static/results.json", "utf8")).meta.isMockModel, published);
  });

  it("summarises how the two versions differ", async () => {
    const api = await import(new URL("../dist-static/api.js", import.meta.url).href);
    // The page's own module, so the sentences shown are the ones tested.
    const { compare } = await import(new URL("../docs/trace.js", import.meta.url).href);
    const ledger = TASKS.find((task) => task.id === "ledger-totals")!.turns[0]!.prompt;
    const run = async (mode: string) => {
      const data = await api.chat({ mode, message: ledger });
      return { mode, ...data, ...data.totals };
    };
    const notes = compare(await run("before"), await run("after"));
    assert.ok(notes.includes("v1 answered wrong"), notes.join(", "));
  });

  it("labels a turn's root span with its real token count, not the sum of the bars", async () => {
    const { rootLabel, traceSize } = await import(new URL("../docs/trace.js", import.meta.url).href);
    // v1's sangeet headcount from the published run: two model calls and one large tool result.
    const run = {
      inputTokens: 16378,
      outputTokens: 87,
      durationMs: 3889.18,
      steps: [
        { kind: "model", inputTokens: 1385, outputTokens: 33, durationMs: 1874.53 },
        { kind: "tool", resultChars: 41272, durationMs: 64.96 },
        { kind: "model", inputTokens: 14993, outputTokens: 54, durationMs: 1946.98 },
      ],
    };
    // The bars add the tool result's estimate on top of the next call's input, which already holds it.
    assert.equal(traceSize(run, "tokens"), 26783);
    assert.equal(rootLabel(run, "tokens"), "16,465 tok");
    assert.equal(rootLabel(run, "time"), "3.89 s");
  });
});
