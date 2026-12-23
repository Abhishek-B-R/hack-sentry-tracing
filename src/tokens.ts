import type { Prices } from "./config.ts";
import type { ChatMessage, TokenUsage, ToolSchema } from "./model/types.ts";

/** Rough token estimate (about four characters per token). Only used where no real count exists. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function messageChars(message: ChatMessage): number {
  if (message.role !== "assistant") return message.content.length;
  const calls = message.toolCalls.reduce((sum, call) => sum + call.name.length + call.arguments.length, 0);
  return message.content.length + calls;
}

export function toolSchemaChars(tools: readonly ToolSchema[]): number {
  return tools.length === 0 ? 0 : JSON.stringify(tools).length;
}

export function estimateRequestTokens(messages: readonly ChatMessage[], tools: readonly ToolSchema[]): number {
  const chars = messages.reduce((sum, message) => sum + messageChars(message), 0) + toolSchemaChars(tools);
  return Math.ceil(chars / 4);
}

export interface Cost {
  input: number;
  output: number;
  total: number;
}

/** Cost in USD from configured per-million-token prices, or undefined when no prices are set. */
export function computeCost(usage: Pick<TokenUsage, "inputTokens" | "outputTokens">, prices: Prices | undefined): Cost | undefined {
  if (!prices) return undefined;
  const input = (usage.inputTokens * prices.inputPerMTok) / 1_000_000;
  const output = (usage.outputTokens * prices.outputPerMTok) / 1_000_000;
  return { input, output, total: input + output };
}
