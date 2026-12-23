/**
 * Ask one question from the terminal:
 *
 *   npm run ask -- "How many guests have confirmed for the sangeet?"
 *   npm run ask -- --mode before "Is Lakeview Lawns free on 14 February 2027?"
 */
import { parseArgs } from "node:util";
import { createSession } from "./agent.ts";
import { AGENT_NAMES, ConfigError, describeStartupError } from "./config.ts";
import { createRuntime } from "./runtime.ts";
import { flushSentry } from "./tracing.ts";

const formatMs = (ms: number): string => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms.toFixed(ms < 10 ? 1 : 0)} ms`);

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options: { mode: { type: "string", default: "after" }, mock: { type: "boolean", default: false } },
    allowPositionals: true,
    strict: true,
  });
  const mode = values.mode;
  if (mode !== "before" && mode !== "after") throw new ConfigError(`--mode must be before or after, got "${mode}"`);
  const question = positionals.join(" ").trim();
  if (!question) throw new ConfigError('Give a question, for example: npm run ask -- "How many guests have confirmed for the sangeet?"');
  if (values.mock) process.env.USE_MOCK_MODEL = "1";

  const runtime = createRuntime({ environment: "cli" });
  for (const notice of runtime.notices) console.log(`note: ${notice}`);
  const session = createSession(mode, { userId: "cli" });
  const result = await runtime.agents[mode].runTurn(session, question);

  console.log(`\n${AGENT_NAMES[mode]} on ${runtime.model.model}\n`);
  for (const step of result.steps) {
    if (step.kind === "model") {
      const what = step.error
        ? `FAILED: ${step.error}`
        : `${step.inputTokens} in / ${step.outputTokens} out, ${step.toolCallsRequested} tool call(s) requested`;
      console.log(`  model  ${formatMs(step.durationMs).padStart(9)}  ${what}`);
    } else {
      const outcome = step.ok ? `${step.resultChars} chars` : `ERROR ${step.errorCode}`;
      console.log(`  tool   ${formatMs(step.durationMs).padStart(9)}  ${step.name} ${step.arguments} -> ${outcome}`);
    }
  }
  console.log(`\n${result.answer}\n`);
  const cost = result.costUsd === undefined ? "" : `, $${result.costUsd.toFixed(5)}`;
  console.log(`${formatMs(result.durationMs)}, ${result.inputTokens} tokens in, ${result.outputTokens} out${cost}, stop: ${result.stopReason}`);
  if (result.traceId) console.log(`Sentry trace: ${result.traceId}  conversation: ${session.id}`);
  if (!(await flushSentry())) console.error("Warning: not every trace reached Sentry before the timeout.");
  if (result.stopReason !== "final_answer") process.exitCode = 2;
}

main().catch(async (error: unknown) => {
  console.error(describeStartupError(error));
  await flushSentry();
  process.exitCode = 1;
});
