import { Agent } from "../src/agent.ts";
import type { Mode } from "../src/config.ts";
import { buildDataset } from "../src/data.ts";
import type { Dataset } from "../src/data.ts";
import { MockModelClient } from "../src/model/mock.ts";
import type { ChatRequest, ChatResponse, ModelClient, ToolCall } from "../src/model/types.ts";
import { DEFAULT_CAPTURE } from "../src/tracing.ts";

export const dataset: Dataset = buildDataset({ seed: 2027, guestCount: 240 });

export function makeAgent(mode: Mode, model: ModelClient = new MockModelClient(), overrides: { maxSteps?: number } = {}): Agent {
  return new Agent({
    mode,
    model,
    dataset,
    config: { maxSteps: overrides.maxSteps ?? 12, temperature: 0, prices: undefined },
    capture: DEFAULT_CAPTURE,
  });
}

type Reply = { text: string } | { calls: Array<{ name: string; arguments: string }> } | { error: Error };

/** A model that plays back a fixed list of replies and records every request it receives. */
export class ScriptedModel implements ModelClient {
  readonly model = "scripted-test-model";
  readonly provider = "test";
  readonly isMock = true;
  readonly requests: ChatRequest[] = [];
  readonly #replies: Reply[];
  readonly #repeatLast: boolean;

  constructor(replies: Reply[], options: { repeatLast?: boolean } = {}) {
    this.#replies = [...replies];
    this.#repeatLast = options.repeatLast ?? false;
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    this.requests.push(structuredClone(request));
    const index = this.requests.length - 1;
    const reply = this.#replies[index] ?? (this.#repeatLast ? this.#replies.at(-1) : undefined);
    if (!reply) throw new Error("ScriptedModel ran out of replies");
    if ("error" in reply) throw reply.error;
    const toolCalls: ToolCall[] = "calls" in reply ? reply.calls.map((call, i) => ({ id: `c${index}-${i}`, ...call })) : [];
    return {
      id: `resp-${index}`,
      model: this.model,
      message: { role: "assistant", content: "text" in reply ? reply.text : "", toolCalls },
      finishReason: toolCalls.length > 0 ? "tool_calls" : "stop",
      usage: { inputTokens: 100, outputTokens: 10, estimated: false },
      retries: 0,
    };
  }
}
