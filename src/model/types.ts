import type { ParametersSchema } from "../tools/types.ts";

/** A tool call as the model emitted it. `arguments` is the raw JSON text, unparsed. */
export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ToolCall[]; reasoning?: string }
  | { role: "tool"; toolCallId: string; name: string; content: string };

export interface ToolSchema {
  name: string;
  description: string;
  parameters: ParametersSchema;
}

export interface ChatRequest {
  messages: ChatMessage[];
  tools: ToolSchema[];
  temperature: number;
  maxTokens?: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  reasoningTokens?: number;
  /** True when the endpoint reported no usage and the numbers are a chars/4 estimate. */
  estimated: boolean;
}

export interface ChatResponse {
  id: string | undefined;
  /** The concrete model that answered, as reported by the endpoint. */
  model: string;
  message: Extract<ChatMessage, { role: "assistant" }>;
  finishReason: string;
  usage: TokenUsage;
  /** How many times the HTTP request was retried before it succeeded. */
  retries: number;
}

export interface ModelClient {
  /** Requested model id, used for span names and gen_ai.request.model. */
  readonly model: string;
  /** Value for gen_ai.provider.name. */
  readonly provider: string;
  readonly isMock: boolean;
  chat(request: ChatRequest): Promise<ChatResponse>;
}

/** A failed model request. `code` is low-cardinality and becomes error.type on the span. */
export class ModelError extends Error {
  override name = "ModelError";
  readonly code: string;
  readonly status: number | undefined;
  /** How many retries were spent before giving up. */
  retries = 0;

  constructor(code: string, message: string, status?: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
