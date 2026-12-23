import { existsSync } from "node:fs";

export type Mode = "before" | "after";

export const MODES: readonly Mode[] = ["before", "after"];

/** Agent names as they appear in Sentry. One name per mode so dashboards split v1 from v2. */
export const AGENT_NAMES: Record<Mode, string> = {
  before: "shaadi-desk-v1",
  after: "shaadi-desk-v2",
};

export interface ModelConfig {
  baseUrl: string;
  apiKey: string | undefined;
  model: string;
  /** Value for gen_ai.provider.name. */
  provider: string;
}

export interface Prices {
  inputPerMTok: number;
  outputPerMTok: number;
}

export interface AppConfig {
  sentryDsn: string | undefined;
  sentryEnvironment: string;
  /** Undefined means "run on the scripted mock model". */
  model: ModelConfig | undefined;
  /** Why the mock is in use, for the notice printed at start-up. */
  mockReason: string | undefined;
  prices: Prices | undefined;
  guestCount: number;
  seed: number;
  maxSteps: number;
  requestTimeoutMs: number;
  temperature: number;
  host: string;
  port: number;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

/** The line to print for a start-up failure: a plain message for user mistakes, the full error for anything else. */
export function describeStartupError(error: unknown): unknown {
  const badFlag = error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS");
  return error instanceof ConfigError || badFlag ? `Configuration problem: ${error.message}` : error;
}

type Env = Record<string, string | undefined>;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function readNumber(
  env: Env,
  key: string,
  fallback: number,
  bounds: { min: number; max: number; integer?: boolean },
): number {
  const raw = clean(env[key]);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  const valid =
    Number.isFinite(value) &&
    value >= bounds.min &&
    value <= bounds.max &&
    (!bounds.integer || Number.isInteger(value));
  if (!valid) {
    const kind = bounds.integer ? "an integer" : "a number";
    throw new ConfigError(`${key} must be ${kind} between ${bounds.min} and ${bounds.max}, got "${raw}"`);
  }
  return value;
}

function readOptionalNumber(env: Env, key: string): number | undefined {
  const raw = clean(env[key]);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new ConfigError(`${key} must be a non-negative number, got "${raw}"`);
  }
  return value;
}

function isTruthy(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

/** Best-effort provider label from the endpoint host. Override with LLM_PROVIDER. */
export function inferProvider(baseUrl: string): string {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return "openai_compatible";
  }
  const known: Array<[string, string]> = [
    ["openrouter.ai", "openrouter"],
    ["groq.com", "groq"],
    ["together.xyz", "together_ai"],
    ["together.ai", "together_ai"],
    ["fireworks.ai", "fireworks"],
    ["cerebras.ai", "cerebras"],
    ["deepinfra.com", "deepinfra"],
    ["mistral.ai", "mistral_ai"],
    ["openai.com", "openai"],
  ];
  for (const [suffix, provider] of known) {
    if (host === suffix || host.endsWith(`.${suffix}`)) return provider;
  }
  if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") return "local";
  return "openai_compatible";
}

function readModel(env: Env): { model: ModelConfig | undefined; mockReason: string | undefined } {
  if (isTruthy(env.USE_MOCK_MODEL)) {
    return { model: undefined, mockReason: "USE_MOCK_MODEL is set" };
  }
  const ownBaseUrl = clean(env.LLM_BASE_URL);
  const baseUrl = ownBaseUrl ?? clean(env.OPENAI_BASE_URL);
  const modelName = clean(env.LLM_MODEL) ?? clean(env.OPENAI_MODEL);
  // OPENAI_API_KEY is often set globally. Only use it with OPENAI_BASE_URL, never send it to whatever host LLM_BASE_URL names.
  const apiKey = clean(env.LLM_API_KEY) ?? (ownBaseUrl ? undefined : clean(env.OPENAI_API_KEY));
  if (!baseUrl || !modelName) {
    const missing = [!baseUrl ? "LLM_BASE_URL" : "", !modelName ? "LLM_MODEL" : ""].filter(Boolean).join(" and ");
    return { model: undefined, mockReason: `${missing} not set` };
  }
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ConfigError(`LLM_BASE_URL is not a valid URL: "${baseUrl}"`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError(`LLM_BASE_URL must be an http(s) URL, got "${baseUrl}"`);
  }
  return {
    model: {
      baseUrl: baseUrl.replace(/\/+$/, ""),
      apiKey,
      model: modelName,
      provider: clean(env.LLM_PROVIDER) ?? inferProvider(baseUrl),
    },
    mockReason: undefined,
  };
}

function readPrices(env: Env): Prices | undefined {
  const input = readOptionalNumber(env, "LLM_PRICE_INPUT_PER_MTOK");
  const output = readOptionalNumber(env, "LLM_PRICE_OUTPUT_PER_MTOK");
  if (input === undefined && output === undefined) return undefined;
  if (input === undefined || output === undefined) {
    throw new ConfigError("Set both LLM_PRICE_INPUT_PER_MTOK and LLM_PRICE_OUTPUT_PER_MTOK, or neither");
  }
  return { inputPerMTok: input, outputPerMTok: output };
}

export function loadConfig(env: Env = process.env): AppConfig {
  const { model, mockReason } = readModel(env);
  return {
    sentryDsn: clean(env.SENTRY_DSN),
    sentryEnvironment: clean(env.SENTRY_ENVIRONMENT) ?? "development",
    model,
    mockReason,
    prices: readPrices(env),
    guestCount: readNumber(env, "GUEST_COUNT", 240, { min: 40, max: 2000, integer: true }),
    seed: readNumber(env, "DATA_SEED", 2027, { min: 0, max: 2 ** 31 - 1, integer: true }),
    maxSteps: readNumber(env, "AGENT_MAX_STEPS", 12, { min: 2, max: 40, integer: true }),
    requestTimeoutMs: readNumber(env, "LLM_TIMEOUT_MS", 120_000, { min: 1_000, max: 600_000, integer: true }),
    temperature: readNumber(env, "LLM_TEMPERATURE", 0, { min: 0, max: 2 }),
    host: clean(env.HOST) ?? "127.0.0.1",
    port: readNumber(env, "PORT", 4317, { min: 1, max: 65535, integer: true }),
  };
}

/** Loads `.env` from the working directory when present. Real env vars win over the file. */
export function loadDotEnv(path = ".env"): void {
  if (existsSync(path)) process.loadEnvFile(path);
}
