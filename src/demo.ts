/**
 * What the demo page needs from the agent. Shared by the local server and the
 * static build, which runs this same code in the browser on the mock model.
 */
import type { Session } from "./agent.ts";
import { AGENT_NAMES } from "./config.ts";
import type { Runtime } from "./runtime.ts";
import { checkAnswer, describeExpectation, TASKS } from "./tasks.ts";
import type { RunOptions } from "./agent.ts";

export function demoInfo(runtime: Runtime) {
  return {
    model: runtime.model.model,
    provider: runtime.model.provider,
    isMockModel: runtime.model.isMock,
    sentryEnabled: runtime.sentry.enabled,
    agents: AGENT_NAMES,
    guestCount: runtime.config.guestCount,
    samples: TASKS.map((task) => ({ id: task.id, title: task.title, prompts: task.turns.map((turn) => turn.prompt) })),
  };
}

/** A sample question has a known right answer, so it gets graded. Anything typed freely does not. */
function gradeFor(runtime: Runtime, message: string): RunOptions {
  for (const task of TASKS) {
    const turn = task.turns.find((candidate) => candidate.prompt === message);
    if (!turn) continue;
    const expectation = turn.expected(runtime.dataset);
    return {
      evaluate: (answer, stopReason) => {
        // Without a final answer the text is the harness's own message, and any digits in it mean nothing.
        const check =
          stopReason === "final_answer" ? checkAnswer(answer, expectation) : { correct: false, detail: `no final answer: ${stopReason}` };
        return { taskId: task.id, correct: check.correct, expected: describeExpectation(expectation), detail: check.detail };
      },
    };
  }
  return {};
}

export async function runDemoTurn(runtime: Runtime, session: Session, message: string) {
  // Taken now because a failed turn is rolled back and does not advance the counter.
  const turn = session.turns + 1;
  const result = await runtime.agents[session.mode].runTurn(session, message, gradeFor(runtime, message));
  return {
    sessionId: session.id,
    agent: AGENT_NAMES[session.mode],
    turn,
    answer: result.answer,
    stopReason: result.stopReason,
    steps: result.steps,
    check: result.evaluation ? { correct: result.evaluation.correct, detail: result.evaluation.detail } : null,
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
  };
}
