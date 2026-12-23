/**
 * The harness: a hand-written tool loop, in two versions selected by `mode`.
 *
 *   before (v1)  the first version, kept with its bugs so they can be traced
 *   after  (v2)  the same loop with the fixes the traces pointed to
 *
 * Tracing is identical in both modes. What differs is listed in POLICIES below
 * and in src/tools.
 */
import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/node";
import type { AppConfig, Mode } from "./config.ts";
import { AGENT_NAMES } from "./config.ts";
import type { Dataset } from "./data.ts";
import { ModelError } from "./model/types.ts";
import type { ChatMessage, ChatResponse, ModelClient, ToolCall, ToolSchema } from "./model/types.ts";
import { computeCost } from "./tokens.ts";
import { buildTools, ToolError } from "./tools/index.ts";
import type { ToolArgs, ToolDefinition } from "./tools/index.ts";
import { validateArgs } from "./tools/validate.ts";
import { vendorCatalogBefore } from "./tools/vendors.ts";
import {
  agentSpanEnd,
  agentSpanStart,
  chatSpanEnd,
  chatSpanStart,
  contextLedgerChars,
  evalAttributes,
  scaleLedgerToTokens,
  SPAN_STATUS_ERROR,
  toolSpanEnd,
  toolSpanStart,
} from "./tracing.ts";
import type { CaptureSettings, ContextLedger, EvalOutcome, RunIdentity, ToolOutcome } from "./tracing.ts";

/* -------------------------------- policies -------------------------------- */

interface HarnessPolicy {
  /** JSON indentation for tool results. v1 pretty-prints, which spends tokens on whitespace. */
  resultIndent: number;
  /** v1 hides the real error from the model behind a generic message. */
  descriptiveErrors: boolean;
  /** v2 refuses to execute a call that already failed twice with the same arguments. */
  loopGuard: boolean;
  /** v2 replaces tool results from earlier turns with a one-line stub. */
  elideStaleToolResults: boolean;
  /** v2 caps any single tool result. 0 means no cap. */
  maxResultChars: number;
}

const POLICIES: Record<Mode, HarnessPolicy> = {
  before: { resultIndent: 2, descriptiveErrors: false, loopGuard: false, elideStaleToolResults: false, maxResultChars: 0 },
  after: { resultIndent: 0, descriptiveErrors: true, loopGuard: true, elideStaleToolResults: true, maxResultChars: 6_000 },
};

const LOOP_GUARD_FAILURES_BEFORE_BLOCK = 2;
const LOOP_GUARD_BLOCKS_BEFORE_STOP = 2;
const STALE_RESULT_KEEP_CHARS = 400;
const GENERIC_TOOL_ERROR = "Tool call failed";

export function buildSystemPrompt(mode: Mode, dataset: Dataset): string {
  if (mode === "before") {
    return [
      `You are Shaadi Desk, a helpful assistant for planning a wedding in ${dataset.homeCity} on 14 February 2027.`,
      "You help the family with the guest list, vendors, venues and the budget. Use the tools to look things up. Be thorough.",
      "",
      "Here is the vendor catalog for reference:",
      JSON.stringify(vendorCatalogBefore(dataset), null, 2),
    ].join("\n");
  }
  return [
    `You are Shaadi Desk, a planning assistant for one wedding in ${dataset.homeCity} on 14 February 2027.`,
    "Rules:",
    "- Every count, quote, payment and availability answer must come from a tool result in this conversation. Never guess one.",
    "- For headcounts call count_guests. Call search_guests only when the user wants to see individual guests.",
    "- Money is in Indian rupees. Tools return whole rupees in *_inr fields. Do arithmetic on those with the calculate tool, not in your head.",
    "- Send dates to tools as YYYY-MM-DD.",
    "- If a tool returns an error, read the message and fix the arguments. Never repeat a call that already failed.",
    "- Answer in one or two sentences and state the numbers. Write rupee amounts like ₹1,62,500.",
  ].join("\n");
}

/* --------------------------------- records -------------------------------- */

export interface ModelStep {
  kind: "model";
  step: number;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  toolCallsRequested: number;
  finishReason: string;
  retries: number;
  contextTokens: ContextLedger;
  /** Only when prices are configured. */
  costUsd?: number;
  error?: string;
}

export interface ToolStep {
  kind: "tool";
  step: number;
  name: string;
  arguments: string;
  ok: boolean;
  errorCode?: string;
  /** What really went wrong. In v1 the model was not told this; `resultPreview` is what it saw. */
  errorMessage?: string;
  durationMs: number;
  resultChars: number;
  resultPreview: string;
}

export type StepRecord = ModelStep | ToolStep;

export type StopReason = "final_answer" | "max_steps" | "loop_guard" | "model_error" | "empty_response";

export interface TurnResult {
  answer: string;
  stopReason: StopReason;
  steps: StepRecord[];
  modelCalls: number;
  toolCalls: number;
  toolErrors: number;
  inputTokens: number;
  outputTokens: number;
  usageEstimated: boolean;
  costUsd: number | undefined;
  durationMs: number;
  /** Sentry trace id for this turn, when Sentry is enabled. */
  traceId: string | undefined;
  evaluation: EvalOutcome | undefined;
}

export interface Session {
  id: string;
  mode: Mode;
  userId: string;
  messages: ChatMessage[];
  turns: number;
}

export function createSession(mode: Mode, options: { id?: string; userId?: string } = {}): Session {
  return { id: options.id ?? `conv_${randomUUID()}`, mode, userId: options.userId ?? "demo-planner", messages: [], turns: 0 };
}

export interface RunOptions {
  /** Grades the final answer. Runs inside the agent span so the verdict lands on it. */
  evaluate?: (answer: string, stopReason: StopReason) => EvalOutcome;
}

export interface AgentOptions {
  mode: Mode;
  model: ModelClient;
  dataset: Dataset;
  config: Pick<AppConfig, "maxSteps" | "temperature" | "prices">;
  capture: CaptureSettings;
}

const PREVIEW_CHARS = 240;

function canonicalArgs(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      const sorted = Object.fromEntries(Object.entries(parsed as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
      return JSON.stringify(sorted);
    }
    return JSON.stringify(parsed);
  } catch {
    return raw;
  }
}

export class Agent {
  readonly mode: Mode;
  readonly name: string;
  readonly systemPrompt: string;
  readonly #model: ModelClient;
  readonly #tools: Map<string, ToolDefinition>;
  readonly #toolSchemas: ToolSchema[];
  readonly #policy: HarnessPolicy;
  readonly #config: AgentOptions["config"];
  readonly #capture: CaptureSettings;

  constructor(options: AgentOptions) {
    this.mode = options.mode;
    this.name = AGENT_NAMES[options.mode];
    this.systemPrompt = buildSystemPrompt(options.mode, options.dataset);
    this.#model = options.model;
    this.#policy = POLICIES[options.mode];
    this.#config = options.config;
    this.#capture = options.capture;
    const tools = buildTools(options.mode, options.dataset);
    this.#tools = new Map(tools.map((tool) => [tool.name, tool]));
    this.#toolSchemas = tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }));
  }

  get toolNames(): string[] {
    return [...this.#tools.keys()];
  }

  /** Runs one user turn to completion. Never throws for model or tool failures; those end up in the result and on the spans. */
  async runTurn(session: Session, userText: string, options: RunOptions = {}): Promise<TurnResult> {
    if (session.mode !== this.mode) throw new Error(`Session is in "${session.mode}" mode but this agent runs "${this.mode}"`);
    const run = (): Promise<TurnResult> =>
      Sentry.withIsolationScope(() => {
        // Set before any gen_ai span starts so every span in this turn carries the conversation id.
        Sentry.setConversationId(session.id);
        Sentry.setUser({ id: session.userId });
        return this.#runTraced(session, userText, options);
      });
    // A turn nested in a request keeps that request's trace; a stand-alone turn gets its own.
    return Sentry.getActiveSpan() ? run() : Sentry.startNewTrace(run);
  }

  #runTraced(session: Session, userText: string, options: RunOptions): Promise<TurnResult> {
    const identity: RunIdentity = { mode: this.mode, conversationId: session.id, turn: session.turns + 1 };
    return Sentry.startSpan(
      {
        op: "gen_ai.invoke_agent",
        name: `invoke_agent ${this.name}`,
        attributes: agentSpanStart(identity, userText, this.#model.isMock, this.#capture),
      },
      async (span) => {
        const result = await this.#loop(session, userText, identity);
        result.traceId = Sentry.getClient() ? span.spanContext().traceId : undefined;
        span.setAttributes(agentSpanEnd({ ...result }, this.#capture));
        if (options.evaluate) {
          result.evaluation = options.evaluate(result.answer, result.stopReason);
          span.setAttributes(evalAttributes(result.evaluation));
        }
        if (result.stopReason !== "final_answer") {
          span.setStatus({ code: SPAN_STATUS_ERROR, message: "internal_error" });
          span.setAttribute("error.type", result.stopReason);
        }
        return result;
      },
    );
  }

  async #loop(session: Session, userText: string, identity: RunIdentity): Promise<TurnResult> {
    const startedAt = performance.now();
    const historyLengthAtStart = session.messages.length;
    session.messages.push({ role: "user", content: userText });

    const steps: StepRecord[] = [];
    const failedCalls = new Map<string, number>();
    const attemptsByTool = new Map<string, number>();
    let loopGuardBlocks = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let usageEstimated = false;
    let answer = "";
    let stopReason: StopReason = "max_steps";

    for (let step = 1; step <= this.#config.maxSteps; step += 1) {
      const requestMessages = this.#requestMessages(session.messages);
      const chat = await this.#callModel(identity, step, requestMessages);
      steps.push(chat.record);
      if (!chat.response) {
        stopReason = "model_error";
        answer = `The model request failed: ${chat.record.error ?? "unknown error"}`;
        break;
      }
      const { response } = chat;
      inputTokens += response.usage.inputTokens;
      outputTokens += response.usage.outputTokens;
      usageEstimated ||= response.usage.estimated;
      session.messages.push(response.message);

      if (response.message.toolCalls.length === 0) {
        answer = response.message.content.trim();
        stopReason = answer === "" ? "empty_response" : "final_answer";
        if (answer === "") answer = "The model returned an empty response.";
        break;
      }

      for (const toolCall of response.message.toolCalls) {
        const key = `${toolCall.name}:${canonicalArgs(toolCall.arguments)}`;
        const priorFailures = failedCalls.get(key) ?? 0;
        const attempt = (attemptsByTool.get(toolCall.name) ?? 0) + 1;
        attemptsByTool.set(toolCall.name, attempt);
        const blocked = this.#policy.loopGuard && priorFailures >= LOOP_GUARD_FAILURES_BEFORE_BLOCK;
        const { outcome, record } = await this.#runTool(identity, step, toolCall, attempt, priorFailures > 0, blocked);
        steps.push(record);
        if (outcome.error) failedCalls.set(key, priorFailures + 1);
        if (outcome.blockedByLoopGuard) loopGuardBlocks += 1;
        session.messages.push({ role: "tool", toolCallId: toolCall.id, name: toolCall.name, content: outcome.content });
      }

      if (loopGuardBlocks >= LOOP_GUARD_BLOCKS_BEFORE_STOP) {
        stopReason = "loop_guard";
        answer = "I stopped because the same tool call kept failing. I could not complete this request.";
        break;
      }
    }

    if (stopReason === "max_steps") {
      answer = `I ran out of steps (${this.#config.maxSteps} model calls) before reaching an answer.`;
    }
    if (stopReason === "model_error") {
      // Leave the conversation as it was before this turn so a retry starts clean.
      session.messages.length = historyLengthAtStart;
    } else {
      if (stopReason === "max_steps" || stopReason === "loop_guard" || stopReason === "empty_response") {
        session.messages.push({ role: "assistant", content: answer, toolCalls: [] });
      }
      session.turns += 1;
    }

    const toolSteps = steps.filter((record): record is ToolStep => record.kind === "tool");
    const cost = computeCost({ inputTokens, outputTokens }, this.#config.prices);
    return {
      answer,
      stopReason,
      steps,
      modelCalls: steps.length - toolSteps.length,
      toolCalls: toolSteps.length,
      toolErrors: toolSteps.filter((record) => !record.ok).length,
      inputTokens,
      outputTokens,
      usageEstimated,
      costUsd: cost?.total,
      durationMs: performance.now() - startedAt,
      traceId: undefined,
      evaluation: undefined,
    };
  }

  /** What actually gets sent to the model: the system prompt plus the history, compacted in v2. */
  #requestMessages(history: readonly ChatMessage[]): ChatMessage[] {
    const system: ChatMessage = { role: "system", content: this.systemPrompt };
    if (!this.#policy.elideStaleToolResults) return [system, ...history];
    let lastUserIndex = -1;
    history.forEach((message, index) => {
      if (message.role === "user") lastUserIndex = index;
    });
    const compacted = history.map((message, index): ChatMessage => {
      if (message.role !== "tool" || index > lastUserIndex || message.content.length <= STALE_RESULT_KEEP_CHARS) return message;
      const stub = { elided: `${message.name} result from an earlier turn (${message.content.length} chars). Call the tool again if you need it.` };
      return { ...message, content: JSON.stringify(stub) };
    });
    return [system, ...compacted];
  }

  async #callModel(
    identity: RunIdentity,
    step: number,
    messages: ChatMessage[],
  ): Promise<{ response: ChatResponse | undefined; record: ModelStep }> {
    const spanInput = {
      identity,
      step,
      model: this.#model.model,
      provider: this.#model.provider,
      temperature: this.#config.temperature,
      messages,
      tools: this.#toolSchemas,
    };
    return Sentry.startSpan(
      { op: "gen_ai.chat", name: `chat ${this.#model.model}`, attributes: chatSpanStart(spanInput, this.#capture) },
      async (span) => {
        const startedAt = performance.now();
        try {
          const response = await this.#model.chat({ messages, tools: this.#toolSchemas, temperature: this.#config.temperature });
          const cost = computeCost(response.usage, this.#config.prices);
          span.setAttributes(chatSpanEnd(spanInput, response, cost, this.#capture));
          const record: ModelStep = {
            kind: "model",
            step,
            durationMs: performance.now() - startedAt,
            inputTokens: response.usage.inputTokens,
            outputTokens: response.usage.outputTokens,
            toolCallsRequested: response.message.toolCalls.length,
            finishReason: response.finishReason,
            retries: response.retries,
            contextTokens: scaleLedgerToTokens(contextLedgerChars(messages, this.#toolSchemas), response.usage.inputTokens),
          };
          if (cost) record.costUsd = cost.total;
          return { response, record };
        } catch (error) {
          const code = error instanceof ModelError ? error.code : "model_client_crashed";
          const message = error instanceof Error ? error.message : String(error);
          const retries = error instanceof ModelError ? error.retries : 0;
          span.setAttribute("agent.model.retries", retries);
          span.setStatus({ code: SPAN_STATUS_ERROR, message: "internal_error" });
          span.setAttribute("error.type", code);
          Sentry.captureException(error);
          const record: ModelStep = {
            kind: "model",
            step,
            durationMs: performance.now() - startedAt,
            inputTokens: 0,
            outputTokens: 0,
            toolCallsRequested: 0,
            finishReason: "error",
            retries,
            contextTokens: scaleLedgerToTokens(contextLedgerChars(messages, this.#toolSchemas), 0),
            error: message,
          };
          return { response: undefined, record };
        }
      },
    );
  }

  async #runTool(
    identity: RunIdentity,
    step: number,
    toolCall: ToolCall,
    attempt: number,
    repeatOfFailedCall: boolean,
    blocked: boolean,
  ): Promise<{ outcome: ToolOutcome; record: ToolStep }> {
    const tool = this.#tools.get(toolCall.name);
    return Sentry.startSpan(
      {
        op: "gen_ai.execute_tool",
        name: `execute_tool ${toolCall.name}`,
        attributes: toolSpanStart(
          {
            identity,
            step,
            toolName: toolCall.name,
            toolDescription: tool?.description,
            toolCallId: toolCall.id,
            rawArguments: toolCall.arguments,
            attempt,
            repeatOfFailedCall,
          },
          this.#capture,
        ),
      },
      async (span) => {
        const startedAt = performance.now();
        const outcome = blocked ? this.#blockedOutcome() : await this.#executeTool(tool, toolCall);
        span.setAttributes(toolSpanEnd(outcome, this.#capture));
        // A failed tool gets an error status so it shows up in the Tool Errors widget.
        if (outcome.error) span.setStatus({ code: SPAN_STATUS_ERROR, message: "internal_error" });
        const record: ToolStep = {
          kind: "tool",
          step,
          name: toolCall.name,
          arguments: toolCall.arguments,
          ok: !outcome.error,
          durationMs: performance.now() - startedAt,
          resultChars: outcome.content.length,
          resultPreview: outcome.content.length > PREVIEW_CHARS ? `${outcome.content.slice(0, PREVIEW_CHARS)}...` : outcome.content,
        };
        if (outcome.error) {
          record.errorCode = outcome.error.code;
          record.errorMessage = outcome.error.message;
        }
        return { outcome, record };
      },
    );
  }

  #blockedOutcome(): ToolOutcome {
    const error = {
      code: "repeated_failing_call",
      message: "This exact call has already failed twice. Do not send it again: change the arguments, or answer with what you already know.",
    };
    return { content: JSON.stringify({ error: error.code, message: error.message }), error, blockedByLoopGuard: true };
  }

  async #executeTool(tool: ToolDefinition | undefined, toolCall: ToolCall): Promise<ToolOutcome> {
    try {
      if (!tool) {
        throw new ToolError("unknown_tool", `There is no tool named "${toolCall.name}". Available tools: ${this.toolNames.join(", ")}.`);
      }
      let parsed: unknown;
      try {
        parsed = toolCall.arguments.trim() === "" ? {} : JSON.parse(toolCall.arguments);
      } catch {
        throw new ToolError("invalid_json", "Tool arguments were not valid JSON. Send a single JSON object.");
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new ToolError("invalid_arguments", "Tool arguments must be a JSON object.");
      }
      const args = parsed as ToolArgs;
      const problems = validateArgs(tool.parameters, args);
      if (problems.length > 0) throw new ToolError("invalid_arguments", `${problems.join("; ")}.`);
      const result = await tool.execute(args);
      return { content: this.#serializeResult(result), error: undefined, blockedByLoopGuard: false };
    } catch (error) {
      const expected = error instanceof ToolError;
      // A ToolError is the tool saying "no"; anything else is a bug in the tool and goes to Sentry Issues.
      if (!expected) Sentry.captureException(error);
      const failure = {
        code: expected ? error.code : "tool_crashed",
        message: expected ? error.message : "The tool hit an internal error.",
      };
      const content = this.#policy.descriptiveErrors
        ? JSON.stringify({ error: failure.code, message: failure.message })
        : JSON.stringify({ error: GENERIC_TOOL_ERROR });
      return { content, error: failure, blockedByLoopGuard: false };
    }
  }

  #serializeResult(result: unknown): string {
    const text = JSON.stringify(result ?? null, null, this.#policy.resultIndent || undefined);
    const cap = this.#policy.maxResultChars;
    if (cap === 0 || text.length <= cap) return text;
    return JSON.stringify({
      truncated: true,
      note: `Result was ${text.length} chars and was cut to ${cap}. Narrow the query (filters, fields, limit) to see the rest.`,
      preview: text.slice(0, cap),
    });
  }
}
