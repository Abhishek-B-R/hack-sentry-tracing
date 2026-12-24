/**
 * Everything that decides what lands on a Sentry span lives here, as plain
 * functions that return attribute bags. The agent loop calls Sentry.startSpan
 * with them. Attribute names follow Sentry's manual instrumentation guide for
 * Agent Tracing (gen_ai.*); the agent.* and eval.* names are this project's own.
 */
import * as Sentry from "@sentry/node";
import type { AppConfig, Mode } from "./config.ts";
import { AGENT_NAMES, ConfigError } from "./config.ts";
import type { ChatMessage, ChatResponse, ToolSchema } from "./model/types.ts";
import type { Cost } from "./tokens.ts";
import { messageChars, toolSchemaChars } from "./tokens.ts";

export type Attributes = Record<string, string | number | boolean>;

export interface CaptureSettings {
  /** When false, prompts, answers, tool arguments and tool results stay out of Sentry. */
  content: boolean;
  /** Upper bound for any single content attribute, in characters. */
  maxAttributeChars: number;
}

export const DEFAULT_CAPTURE: CaptureSettings = { content: true, maxAttributeChars: 20_000 };

export const SPAN_STATUS_ERROR = 2;

const RELEASE = "shaadi-desk@1.0.0";

/* ------------------------------ Sentry set-up ------------------------------ */

export interface SentryState {
  enabled: boolean;
  capture: CaptureSettings;
}

export function initSentry(config: AppConfig, env: Record<string, string | undefined> = process.env): SentryState {
  const capture: CaptureSettings = {
    content: !["0", "false", "no", "off"].includes((env.SENTRY_CAPTURE_CONTENT ?? "").trim().toLowerCase()),
    maxAttributeChars: DEFAULT_CAPTURE.maxAttributeChars,
  };
  if (!config.sentryDsn) return { enabled: false, capture };
  Sentry.init({
    dsn: config.sentryDsn,
    environment: config.sentryEnvironment,
    release: RELEASE,
    tracesSampler,
    // SENTRY_DEBUG=1 prints what the SDK is doing, for when traces do not show up.
    debug: ["1", "true", "yes", "on"].includes((env.SENTRY_DEBUG ?? "").trim().toLowerCase()),
    // Never attach sentry-trace or baggage headers to requests going to the model provider.
    tracePropagationTargets: [],
    // On by default in the SDK. Bodies and stack variables would carry prompts, and possibly the model API key.
    dataCollection: { httpBodies: [], stackFrameVariables: false },
    beforeSend: (event) => (capture.content ? event : redactErrorEvent(event)),
  });
  if (!Sentry.getClient()?.getDsn()) throw new ConfigError("SENTRY_DSN is not a valid DSN. Copy it from Project Settings > Client Keys (DSN)");
  return { enabled: true, capture };
}

/** Error messages can quote prompts, tool arguments or provider replies. Keeps type and stack, drops the words. */
export function redactErrorEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent {
  delete event.breadcrumbs;
  for (const exception of event.exception?.values ?? []) exception.value = "[content capture is off]";
  return event;
}

interface SamplingInput {
  attributes?: Record<string, unknown>;
  inheritOrSampleWith(fallbackRate: number): number;
}

/**
 * Sampling is decided once, at the root span, and every child inherits it. So:
 * keep every agent run and every chat request (dropping the root would drop all
 * of its model and tool spans), and skip requests for the demo page's own files.
 */
export function tracesSampler({ attributes, inheritOrSampleWith }: SamplingInput): number {
  if (attributes?.["gen_ai.operation.name"]) return 1;
  if (attributes?.["sentry.op"] === "http.server") return attributes["url.path"] === "/api/chat" ? 1 : 0;
  return inheritOrSampleWith(1);
}

/** Resolves to false when Sentry is on but not everything was sent before the timeout. */
export async function flushSentry(timeoutMs = 10_000): Promise<boolean> {
  return Sentry.getClient() ? Sentry.flush(timeoutMs) : true;
}

/* --------------------------- message conversion --------------------------- */

type MessagePart =
  | { type: "text"; content: string }
  | { type: "reasoning"; content: string }
  | { type: "tool_call"; id: string; name: string; arguments: unknown }
  | { type: "tool_call_response"; id: string; name: string; content: string };

export interface SentryMessage {
  role: "user" | "assistant" | "tool";
  parts: MessagePart[];
}

function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Converts chat messages to the {role, parts} shape Sentry reads. System messages are dropped; they go in gen_ai.system_instructions. */
export function toSentryMessages(messages: readonly ChatMessage[]): SentryMessage[] {
  const converted: SentryMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") continue;
    if (message.role === "user") {
      converted.push({ role: "user", parts: [{ type: "text", content: message.content }] });
    } else if (message.role === "tool") {
      converted.push({
        role: "tool",
        parts: [{ type: "tool_call_response", id: message.toolCallId, name: message.name, content: message.content }],
      });
    } else {
      const parts: MessagePart[] = [];
      if (message.reasoning) parts.push({ type: "reasoning", content: message.reasoning });
      if (message.content) parts.push({ type: "text", content: message.content });
      for (const call of message.toolCalls) {
        parts.push({ type: "tool_call", id: call.id, name: call.name, arguments: parseArguments(call.arguments) });
      }
      converted.push({ role: "assistant", parts });
    }
  }
  return converted;
}

export function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const marker = ` ...[${text.length - maxChars} more chars not sent to Sentry]`;
  return text.slice(0, Math.max(0, maxChars)) + marker;
}

/**
 * Serialises messages for a span attribute and keeps the result under the size
 * cap by shortening the longest text parts first. The JSON stays valid, and the
 * first user message survives, which is what Sentry builds conversation titles from.
 */
export function messagesAttribute(messages: readonly SentryMessage[], maxChars: number): { json: string; truncated: boolean } {
  let json = JSON.stringify(messages);
  if (json.length <= maxChars) return { json, truncated: false };
  for (let perPart = 4_000; perPart >= 125; perPart = Math.floor(perPart / 2)) {
    const shortened = messages.map((message) => ({
      role: message.role,
      parts: message.parts.map((part) => {
        if (part.type === "tool_call") {
          const text = JSON.stringify(part.arguments) ?? "";
          return text.length > perPart ? { ...part, arguments: truncateText(text, perPart) } : part;
        }
        return { ...part, content: truncateText(part.content, perPart) };
      }),
    }));
    json = JSON.stringify(shortened);
    if (json.length <= maxChars) return { json, truncated: true };
  }
  // Still too big: keep the first user message and the most recent messages that fit.
  const kept: SentryMessage[] = [];
  const firstUser = messages.find((message) => message.role === "user");
  let budget = maxChars - 200;
  if (firstUser) {
    // Escaping can make the JSON of a text much longer than the text, so shrink the head until it fits.
    for (const headChars of [500, 125, 32, 0]) {
      const head: SentryMessage = {
        role: "user",
        parts: firstUser.parts.map((part) => ("content" in part ? { ...part, content: truncateText(part.content, headChars) } : part)),
      };
      const size = JSON.stringify(head).length;
      if (size <= budget || headChars === 0) {
        if (size <= budget) {
          kept.push(head);
          budget -= size;
        }
        break;
      }
    }
  }
  const tail: SentryMessage[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message === firstUser) continue;
    const compact: SentryMessage = {
      role: message.role,
      parts: message.parts.map((part) =>
        part.type === "tool_call" ? { ...part, arguments: truncateText(JSON.stringify(part.arguments) ?? "", 125) } : { ...part, content: truncateText(part.content, 125) },
      ),
    };
    const size = JSON.stringify(compact).length + 1;
    if (size > budget) break;
    budget -= size;
    tail.unshift(compact);
  }
  return { json: JSON.stringify([...kept, ...tail]), truncated: true };
}

/* ------------------------------ context ledger ----------------------------- */

export interface ContextLedger {
  system: number;
  toolDefinitions: number;
  user: number;
  assistant: number;
  /** Tool results produced during the current turn. */
  toolResultsCurrent: number;
  /** Tool results from earlier turns that are being sent again. */
  toolResultsStale: number;
}

/** Characters of the request by source. This is what turns "input tokens: 9,000" into "of which 7,400 are old tool results". */
export function contextLedgerChars(messages: readonly ChatMessage[], tools: readonly ToolSchema[]): ContextLedger {
  let lastUserIndex = -1;
  messages.forEach((message, index) => {
    if (message.role === "user") lastUserIndex = index;
  });
  const ledger: ContextLedger = { system: 0, toolDefinitions: toolSchemaChars(tools), user: 0, assistant: 0, toolResultsCurrent: 0, toolResultsStale: 0 };
  messages.forEach((message, index) => {
    const chars = messageChars(message);
    if (message.role === "system") ledger.system += chars;
    else if (message.role === "user") ledger.user += chars;
    else if (message.role === "assistant") ledger.assistant += chars;
    else if (index > lastUserIndex) ledger.toolResultsCurrent += chars;
    else ledger.toolResultsStale += chars;
  });
  return ledger;
}

/** Splits the real input token count across sources in proportion to their characters. The parts add up to the input exactly. */
export function scaleLedgerToTokens(chars: ContextLedger, inputTokens: number): ContextLedger {
  const total = Object.values(chars).reduce((sum, value) => sum + value, 0);
  // Round the running total, not each part, so rounding errors cannot accumulate.
  let charsSoFar = 0;
  let tokensSoFar = 0;
  const scale = (value: number): number => {
    if (total === 0) return 0;
    charsSoFar += value;
    const upTo = Math.round((charsSoFar / total) * inputTokens);
    const share = upTo - tokensSoFar;
    tokensSoFar = upTo;
    return share;
  };
  return {
    system: scale(chars.system),
    toolDefinitions: scale(chars.toolDefinitions),
    user: scale(chars.user),
    assistant: scale(chars.assistant),
    toolResultsCurrent: scale(chars.toolResultsCurrent),
    toolResultsStale: scale(chars.toolResultsStale),
  };
}

/* ----------------------------- attribute bags ----------------------------- */

export interface RunIdentity {
  mode: Mode;
  conversationId: string;
  turn: number;
}

function baseAttributes(identity: RunIdentity): Attributes {
  return {
    "gen_ai.agent.name": AGENT_NAMES[identity.mode],
    "gen_ai.conversation.id": identity.conversationId,
    "agent.mode": identity.mode,
    "agent.turn": identity.turn,
  };
}

export function agentSpanStart(identity: RunIdentity, userText: string, isMockModel: boolean, capture: CaptureSettings): Attributes {
  const attributes: Attributes = {
    ...baseAttributes(identity),
    "gen_ai.operation.name": "invoke_agent",
    "agent.model.is_mock": isMockModel,
  };
  if (capture.content) {
    attributes["gen_ai.input.messages"] = messagesAttribute([{ role: "user", parts: [{ type: "text", content: userText }] }], capture.maxAttributeChars).json;
  }
  return attributes;
}

export interface TurnSummary {
  answer: string;
  stopReason: string;
  modelCalls: number;
  toolCalls: number;
  toolErrors: number;
  inputTokens: number;
  outputTokens: number;
  usageEstimated: boolean;
  costUsd: number | undefined;
}

export function agentSpanEnd(summary: TurnSummary, capture: CaptureSettings): Attributes {
  const attributes: Attributes = {
    "agent.stop_reason": summary.stopReason,
    "agent.model_calls": summary.modelCalls,
    "agent.tool_calls": summary.toolCalls,
    "agent.tool_errors": summary.toolErrors,
    // Run totals live under agent.* so they are never added to the per-call gen_ai.usage.* numbers.
    "agent.usage.input_total": summary.inputTokens,
    "agent.usage.output_total": summary.outputTokens,
    "agent.usage.estimated": summary.usageEstimated,
  };
  if (summary.costUsd !== undefined) attributes["agent.cost.usd"] = summary.costUsd;
  if (capture.content) {
    attributes["gen_ai.output.messages"] = messagesAttribute([{ role: "assistant", parts: [{ type: "text", content: summary.answer }] }], capture.maxAttributeChars).json;
  }
  return attributes;
}

export interface EvalOutcome {
  taskId: string;
  correct: boolean;
  expected: string;
  detail: string;
}

export function evalAttributes(outcome: EvalOutcome): Attributes {
  return {
    "eval.task_id": outcome.taskId,
    "eval.correct": outcome.correct,
    "eval.expected": outcome.expected,
    "eval.detail": outcome.detail,
  };
}

export interface ChatSpanInput {
  identity: RunIdentity;
  step: number;
  model: string;
  provider: string;
  temperature: number;
  messages: readonly ChatMessage[];
  tools: readonly ToolSchema[];
}

export function chatSpanStart(input: ChatSpanInput, capture: CaptureSettings): Attributes {
  const attributes: Attributes = {
    ...baseAttributes(input.identity),
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": input.provider,
    "gen_ai.request.model": input.model,
    "gen_ai.request.temperature": input.temperature,
    "agent.step": input.step,
    "agent.context.messages": input.messages.length,
  };
  if (capture.content) {
    const system = input.messages.find((message) => message.role === "system");
    if (system) attributes["gen_ai.system_instructions"] = truncateText(system.content, capture.maxAttributeChars);
    attributes["gen_ai.tool.definitions"] = truncateText(
      JSON.stringify(input.tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }))),
      capture.maxAttributeChars,
    );
    const captured = messagesAttribute(toSentryMessages(input.messages), capture.maxAttributeChars);
    attributes["gen_ai.input.messages"] = captured.json;
    attributes["agent.capture.input_truncated"] = captured.truncated;
  }
  return attributes;
}

export function chatSpanEnd(input: ChatSpanInput, response: ChatResponse, cost: Cost | undefined, capture: CaptureSettings): Attributes {
  const { usage } = response;
  const attributes: Attributes = {
    "gen_ai.response.model": response.model,
    "gen_ai.response.finish_reasons": JSON.stringify([response.finishReason]),
    // input_tokens is the total, cached tokens included; output_tokens includes reasoning tokens.
    "gen_ai.usage.input_tokens": usage.inputTokens,
    "gen_ai.usage.output_tokens": usage.outputTokens,
    "gen_ai.usage.total_tokens": usage.inputTokens + usage.outputTokens,
    "agent.usage.estimated": usage.estimated,
    "agent.model.retries": response.retries,
    "agent.response.tool_calls": response.message.toolCalls.length,
  };
  if (response.id) attributes["gen_ai.response.id"] = response.id;
  if (usage.cachedInputTokens !== undefined) attributes["gen_ai.usage.cache_read.input_tokens"] = usage.cachedInputTokens;
  if (usage.reasoningTokens !== undefined) attributes["gen_ai.usage.reasoning.output_tokens"] = usage.reasoningTokens;
  if (cost) {
    // A numeric total tells Sentry to keep these figures instead of estimating from its own price table.
    attributes["gen_ai.cost.total_tokens"] = cost.total;
    attributes["gen_ai.cost.input_tokens"] = cost.input;
    attributes["gen_ai.cost.output_tokens"] = cost.output;
  }

  const tokens = scaleLedgerToTokens(contextLedgerChars(input.messages, input.tools), usage.inputTokens);
  attributes["agent.context.size.system"] = tokens.system;
  attributes["agent.context.size.tool_definitions"] = tokens.toolDefinitions;
  attributes["agent.context.size.user"] = tokens.user;
  attributes["agent.context.size.assistant"] = tokens.assistant;
  attributes["agent.context.size.tool_results_current"] = tokens.toolResultsCurrent;
  attributes["agent.context.size.tool_results_stale"] = tokens.toolResultsStale;

  if (capture.content) {
    attributes["gen_ai.output.messages"] = messagesAttribute(toSentryMessages([response.message]), capture.maxAttributeChars).json;
  }
  return attributes;
}

export interface ToolSpanInput {
  identity: RunIdentity;
  step: number;
  toolName: string;
  toolDescription: string | undefined;
  toolCallId: string;
  rawArguments: string;
  /** How many times this tool has been called in this turn, this call included. */
  attempt: number;
  /** True when the same tool with the same arguments already failed in this turn. */
  repeatOfFailedCall: boolean;
}

export function toolSpanStart(input: ToolSpanInput, capture: CaptureSettings): Attributes {
  const attributes: Attributes = {
    ...baseAttributes(input.identity),
    "gen_ai.operation.name": "execute_tool",
    "gen_ai.tool.name": input.toolName,
    "gen_ai.tool.call.id": input.toolCallId,
    "agent.step": input.step,
    "agent.tool.attempt": input.attempt,
    "agent.tool.repeat_of_failed_call": input.repeatOfFailedCall,
  };
  if (input.toolDescription) attributes["gen_ai.tool.description"] = input.toolDescription;
  if (capture.content) attributes["gen_ai.tool.call.arguments"] = truncateText(input.rawArguments, capture.maxAttributeChars);
  return attributes;
}

export interface ToolOutcome {
  /** Exactly what the model will read as the tool result. */
  content: string;
  error: { code: string; message: string } | undefined;
  blockedByLoopGuard: boolean;
}

export function toolSpanEnd(outcome: ToolOutcome, capture: CaptureSettings): Attributes {
  const attributes: Attributes = {
    "agent.tool.result_chars": outcome.content.length,
    "agent.tool.result_size_est": Math.ceil(outcome.content.length / 4),
    "agent.tool.blocked_by_loop_guard": outcome.blockedByLoopGuard,
  };
  if (outcome.error) {
    attributes["error.type"] = outcome.error.code;
    // The real reason, even when the harness showed the model something vaguer.
    // It can quote the arguments, so it counts as content.
    if (capture.content) attributes["agent.tool.error_message"] = truncateText(outcome.error.message, 500);
  }
  if (capture.content) attributes["gen_ai.tool.call.result"] = truncateText(outcome.content, capture.maxAttributeChars);
  return attributes;
}
