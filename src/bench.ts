/**
 * Runs the fixed task set against both agent versions and reports, per turn:
 * correctness, model calls, tool calls, tool errors, latency, tokens and cost.
 *
 *   npm run bench                     both versions, every task
 *   npm run bench -- --mode after     one version
 *   npm run bench -- --task venue-check --repeat 3
 *   npm run demo                      the same run on the scripted mock model, offline
 *   npm run bench -- --publish        also write docs/results.json for the static replay page
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createSession } from "./agent.ts";
import type { StepRecord, TurnResult } from "./agent.ts";
import { AGENT_NAMES, ConfigError, describeStartupError, MODES } from "./config.ts";
import type { Mode } from "./config.ts";
import { createRuntime } from "./runtime.ts";
import type { Runtime } from "./runtime.ts";
import { checkAnswer, describeExpectation, TASKS } from "./tasks.ts";
import type { Task } from "./tasks.ts";
import { flushSentry } from "./tracing.ts";

export interface BenchRow {
  taskId: string;
  turn: number;
  mode: Mode;
  repeat: number;
  prompt: string;
  answer: string;
  correct: boolean;
  checkDetail: string;
  stopReason: string;
  modelCalls: number;
  toolCalls: number;
  toolErrors: number;
  durationMs: number;
  toolDurationMs: number;
  inputTokens: number;
  outputTokens: number;
  /** True when the endpoint reported no usage for some call, so the token counts are not measurements. */
  usageEstimated: boolean;
  costUsd: number | undefined;
  conversationId: string;
  traceId: string | undefined;
  steps: StepRecord[];
}

export interface BenchSummary {
  mode: Mode;
  turns: number;
  correct: number;
  modelCalls: number;
  toolCalls: number;
  toolErrors: number;
  durationMs: number;
  toolDurationMs: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number | undefined;
}

export interface BenchOptions {
  modes: Mode[];
  tasks: readonly Task[];
  repeat: number;
  delayMs: number;
  onRow?: (row: BenchRow) => void;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function toRow(task: Task, turnIndex: number, mode: Mode, repeat: number, prompt: string, conversationId: string, result: TurnResult): BenchRow {
  const toolDurationMs = result.steps.reduce((sum, step) => (step.kind === "tool" ? sum + step.durationMs : sum), 0);
  return {
    taskId: task.id,
    turn: turnIndex + 1,
    mode,
    repeat,
    prompt,
    answer: result.answer,
    correct: result.evaluation?.correct ?? false,
    checkDetail: result.evaluation?.detail ?? "not evaluated",
    stopReason: result.stopReason,
    modelCalls: result.modelCalls,
    toolCalls: result.toolCalls,
    toolErrors: result.toolErrors,
    durationMs: result.durationMs,
    toolDurationMs,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    usageEstimated: result.usageEstimated,
    costUsd: result.costUsd,
    conversationId,
    traceId: result.traceId,
    steps: result.steps,
  };
}

export async function runBench(runtime: Runtime, options: BenchOptions): Promise<BenchRow[]> {
  const runId = Date.now().toString(36);
  const rows: BenchRow[] = [];
  let first = true;
  for (let repeat = 1; repeat <= options.repeat; repeat += 1) {
    for (const task of options.tasks) {
      for (const mode of options.modes) {
        const version = mode === "before" ? "v1" : "v2";
        // One conversation per task and version: the turns of a task share an id, nothing else does.
        const session = createSession(mode, { id: `bench-${runId}-${version}-${task.id}-r${repeat}`, userId: "bench-runner" });
        for (const [turnIndex, turn] of task.turns.entries()) {
          if (!first && options.delayMs > 0) await sleep(options.delayMs);
          first = false;
          const expectation = turn.expected(runtime.dataset);
          const result = await runtime.agents[mode].runTurn(session, turn.prompt, {
            evaluate: (answer, stopReason) => {
              // Without a final answer the text is the harness's own message, and any digits in it mean nothing.
              const check =
                stopReason === "final_answer" ? checkAnswer(answer, expectation) : { correct: false, detail: `no final answer: ${stopReason}` };
              return { taskId: task.id, correct: check.correct, expected: describeExpectation(expectation), detail: check.detail };
            },
          });
          const row = toRow(task, turnIndex, mode, repeat, turn.prompt, session.id, result);
          rows.push(row);
          options.onRow?.(row);
        }
      }
    }
  }
  return rows;
}

export function summarize(rows: readonly BenchRow[], mode: Mode): BenchSummary {
  const own = rows.filter((row) => row.mode === mode);
  const sum = (pick: (row: BenchRow) => number): number => own.reduce((total, row) => total + pick(row), 0);
  const priced = own.length > 0 && own.every((row) => row.costUsd !== undefined);
  return {
    mode,
    turns: own.length,
    correct: own.filter((row) => row.correct).length,
    modelCalls: sum((row) => row.modelCalls),
    toolCalls: sum((row) => row.toolCalls),
    toolErrors: sum((row) => row.toolErrors),
    durationMs: sum((row) => row.durationMs),
    toolDurationMs: sum((row) => row.toolDurationMs),
    inputTokens: sum((row) => row.inputTokens),
    outputTokens: sum((row) => row.outputTokens),
    costUsd: priced ? sum((row) => row.costUsd ?? 0) : undefined,
  };
}

/* -------------------------------- reporting ------------------------------- */

const formatMs = (ms: number): string => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms.toFixed(ms < 10 ? 1 : 0)} ms`);
const formatCost = (cost: number | undefined): string => (cost === undefined ? "n/a" : `$${cost.toFixed(5)}`);
const formatInt = (value: number): string => value.toLocaleString("en-US");

function change(before: number, after: number): string {
  if (before === 0) return after === 0 ? "0%" : "n/a";
  const percent = ((after - before) / before) * 100;
  return `${percent > 0 ? "+" : ""}${percent.toFixed(1)}%`;
}

function table(headers: string[], lines: string[][], markdown: boolean): string {
  if (markdown) {
    const row = (cells: string[]): string => `| ${cells.join(" | ")} |`;
    return [row(headers), row(headers.map(() => "---")), ...lines.map(row)].join("\n");
  }
  const widths = headers.map((header, index) => Math.max(header.length, ...lines.map((line) => (line[index] ?? "").length)));
  const row = (cells: string[]): string => cells.map((cell, index) => cell.padEnd(widths[index] ?? 0)).join("  ");
  return [row(headers), widths.map((width) => "-".repeat(width)).join("  "), ...lines.map(row)].join("\n");
}

export function renderReport(rows: readonly BenchRow[], modes: readonly Mode[], markdown: boolean): string {
  const repeated = rows.some((row) => row.repeat > 1);
  const perTurn = table(
    ["task", ...(repeated ? ["run"] : []), "turn", "agent", "ok", "model calls", "tool calls", "tool errors", "latency", "tool time", "tokens in", "tokens out", "cost", "stop"],
    rows.map((row) => [
      row.taskId,
      ...(repeated ? [String(row.repeat)] : []),
      String(row.turn),
      AGENT_NAMES[row.mode],
      row.correct ? "yes" : "NO",
      String(row.modelCalls),
      String(row.toolCalls),
      String(row.toolErrors),
      formatMs(row.durationMs),
      formatMs(row.toolDurationMs),
      formatInt(row.inputTokens),
      formatInt(row.outputTokens),
      formatCost(row.costUsd),
      row.stopReason,
    ]),
    markdown,
  );

  const summaries = modes.map((mode) => summarize(rows, mode));
  const metric = (label: string, pick: (summary: BenchSummary) => number, format: (value: number) => string): string[] => {
    const cells = [label, ...summaries.map((summary) => format(pick(summary)))];
    const [first, second] = summaries;
    if (first && second) cells.push(change(pick(first), pick(second)));
    return cells;
  };
  const totals = table(
    ["total", ...summaries.map((summary) => AGENT_NAMES[summary.mode]), ...(summaries.length === 2 ? ["change"] : [])],
    [
      ["correct turns", ...summaries.map((summary) => `${summary.correct}/${summary.turns}`), ...(summaries.length === 2 ? [""] : [])],
      metric("model calls", (summary) => summary.modelCalls, String),
      metric("tool calls", (summary) => summary.toolCalls, String),
      metric("tool errors", (summary) => summary.toolErrors, String),
      metric("latency", (summary) => summary.durationMs, formatMs),
      metric("time inside tools", (summary) => summary.toolDurationMs, formatMs),
      metric("input tokens", (summary) => summary.inputTokens, formatInt),
      metric("output tokens", (summary) => summary.outputTokens, formatInt),
      summaries.every((summary) => summary.costUsd !== undefined)
        ? metric("cost", (summary) => summary.costUsd ?? 0, formatCost)
        : ["cost", ...summaries.map(() => "n/a"), ...(summaries.length === 2 ? [""] : [])],
    ],
    markdown,
  );
  return markdown ? `### Per turn\n\n${perTurn}\n\n### Totals\n\n${totals}\n` : `${perTurn}\n\n${totals}\n`;
}

/** Reasons not to quote a run as it stands. Printed after the run and saved with the tables. */
export function runWarnings(rows: readonly BenchRow[]): string[] {
  const warnings: string[] = [];
  const failed = rows.filter((row) => row.stopReason === "model_error").length;
  if (failed > 0) {
    warnings.push(`${failed} of ${rows.length} turns ended because a model request failed. Their latency and token counts are incomplete, so do not quote these totals.`);
  }
  const estimated = rows.filter((row) => row.usageEstimated).length;
  if (estimated > 0) {
    warnings.push(`The endpoint did not report token usage for ${estimated} of ${rows.length} turns. Their token counts (and cost) are estimates.`);
  }
  return warnings;
}

/* ----------------------------------- CLI ---------------------------------- */

function parseCli(argv: string[]): { modes: Mode[]; tasks: readonly Task[]; repeat: number; mock: boolean; publish: boolean } {
  const { values } = parseArgs({
    args: argv,
    options: { mode: { type: "string", default: "both" }, task: { type: "string" }, repeat: { type: "string", default: "1" }, mock: { type: "boolean", default: false }, publish: { type: "boolean", default: false } },
    strict: true,
  });
  let modes: Mode[];
  if (values.mode === "both") modes = [...MODES];
  else if (values.mode === "before" || values.mode === "after") modes = [values.mode];
  else throw new ConfigError(`--mode must be before, after or both, got "${values.mode}"`);

  let tasks: readonly Task[] = TASKS;
  if (values.task) {
    tasks = TASKS.filter((task) => task.id === values.task);
    if (tasks.length === 0) throw new ConfigError(`Unknown task "${values.task}". Tasks: ${TASKS.map((task) => task.id).join(", ")}`);
  }
  const repeat = Number(values.repeat);
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > 20) throw new ConfigError(`--repeat must be an integer from 1 to 20, got "${values.repeat}"`);
  return { modes, tasks, repeat, mock: values.mock, publish: values.publish };
}

function readDelayMs(): number {
  const raw = process.env.BENCH_DELAY_MS?.trim();
  if (!raw) return 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 120_000) throw new ConfigError(`BENCH_DELAY_MS must be between 0 and 120000, got "${raw}"`);
  return value;
}

async function main(): Promise<void> {
  const cli = parseCli(process.argv.slice(2));
  const delayMs = readDelayMs();
  if (cli.mock) process.env.USE_MOCK_MODEL = "1";
  const runtime = createRuntime({ environment: "bench" });
  for (const notice of runtime.notices) console.log(`note: ${notice}`);
  console.log(`model: ${runtime.model.model} (${runtime.model.provider}), guests: ${runtime.config.guestCount}, seed: ${runtime.config.seed}\n`);

  const startedAt = new Date();
  const rows = await runBench(runtime, {
    modes: cli.modes,
    tasks: cli.tasks,
    repeat: cli.repeat,
    delayMs,
    onRow: (row) => {
      const verdict = row.correct ? "ok " : "NO ";
      console.log(`${verdict} ${AGENT_NAMES[row.mode]}  ${row.taskId} turn ${row.turn}  ${formatMs(row.durationMs)}  ${formatInt(row.inputTokens)} in / ${formatInt(row.outputTokens)} out  ${row.stopReason}`);
      if (!row.correct) console.log(`     ${row.checkDetail}`);
    },
  });
  const flushed = await flushSentry();
  // The mock's counts are always estimates, and it already carries its own notice.
  const warnings = runtime.model.isMock ? [] : runWarnings(rows);

  console.log(`\n${renderReport(rows, cli.modes, false)}`);
  if (runtime.model.isMock) console.log("These numbers come from the scripted mock model. They show that the pipeline works, not how a model performs.\n");

  for (const warning of warnings) console.log(`warning: ${warning}\n`);

  const directory = "bench-results";
  mkdirSync(directory, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[-:.]/g, "");
  const slug = runtime.model.model.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const base = runtime.model.isMock ? "mock-latest" : `${slug}-${stamp}`;
  const meta = {
    startedAt: startedAt.toISOString(),
    model: runtime.model.model,
    provider: runtime.model.provider,
    isMockModel: runtime.model.isMock,
    sentryEnabled: runtime.sentry.enabled,
    guestCount: runtime.config.guestCount,
    seed: runtime.config.seed,
    prices: runtime.config.prices ?? null,
    repeat: cli.repeat,
  };
  writeFileSync(join(directory, `${base}.json`), `${JSON.stringify({ meta, rows }, null, 2)}\n`);
  const header = `Model: \`${meta.model}\` via ${meta.provider}. ${meta.guestCount} guests, seed ${meta.seed}, ${meta.startedAt}.${meta.isMockModel ? " MOCK MODEL: not real measurements." : ""}\n\n${warnings.map((warning) => `Warning: ${warning}\n\n`).join("")}`;
  writeFileSync(join(directory, `${base}.md`), header + renderReport(rows, cli.modes, true));
  console.log(`Saved ${join(directory, `${base}.json`)} and ${join(directory, `${base}.md`)}`);
  if (cli.publish) {
    // Mock runs go to a git-ignored file, so they can be previewed but never committed as if they were data.
    const target = join("docs", meta.isMockModel ? "results.mock.json" : "results.json");
    writeFileSync(target, `${JSON.stringify({ meta, rows })}\n`);
    console.log(`Wrote ${target} for the replay page (docs/index.html).`);
  }
  if (runtime.sentry.enabled) {
    console.log(
      flushed
        ? "Traces were handed to Sentry. Each row's traceId and conversationId are in the JSON file."
        : "warning: not every trace reached Sentry before the timeout. Run again with SENTRY_DEBUG=1 to see why.",
    );
  }
}

if (import.meta.main) {
  main().catch(async (error: unknown) => {
    console.error(describeStartupError(error));
    await flushSentry();
    process.exitCode = 1;
  });
}
