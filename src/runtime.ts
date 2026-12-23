import { Agent } from "./agent.ts";
import type { AppConfig, Mode } from "./config.ts";
import { loadConfig, loadDotEnv } from "./config.ts";
import { buildDataset } from "./data.ts";
import type { Dataset } from "./data.ts";
import { MockModelClient } from "./model/mock.ts";
import { OpenAICompatibleClient } from "./model/openaiCompatible.ts";
import type { ModelClient } from "./model/types.ts";
import { initSentry } from "./tracing.ts";
import type { SentryState } from "./tracing.ts";

export interface Runtime {
  config: AppConfig;
  sentry: SentryState;
  dataset: Dataset;
  model: ModelClient;
  agents: Record<Mode, Agent>;
  /** One-line notices about what is switched off, for printing at start-up. */
  notices: string[];
}

export function createModelClient(config: AppConfig): ModelClient {
  return config.model
    ? new OpenAICompatibleClient({ config: config.model, timeoutMs: config.requestTimeoutMs })
    : new MockModelClient();
}

/** Reads the environment once and wires everything together. Call before anything else so Sentry starts first. */
export function createRuntime(overrides: { environment?: string } = {}): Runtime {
  loadDotEnv();
  const config = loadConfig();
  if (!process.env.SENTRY_ENVIRONMENT?.trim()) {
    // Mock runs get their own environment so they can never be mistaken for model measurements in Sentry.
    config.sentryEnvironment = config.model ? (overrides.environment ?? config.sentryEnvironment) : "mock";
  }
  const sentry = initSentry(config);
  const dataset = buildDataset({ seed: config.seed, guestCount: config.guestCount });
  const model = createModelClient(config);
  const agentFor = (mode: Mode): Agent => new Agent({ mode, model, dataset, config, capture: sentry.capture });

  const notices: string[] = [];
  if (!sentry.enabled) notices.push("SENTRY_DSN is not set: the agent runs normally but no traces are sent.");
  if (model.isMock) {
    notices.push(`Using the scripted mock model (${config.mockReason ?? "no model configured"}). Tokens are estimates and timings are not real model timings.`);
  }
  return { config, sentry, dataset, model, agents: { before: agentFor("before"), after: agentFor("after") }, notices };
}
