/* The static build's api.js: the same harness, tools and mock model, running in this browser tab. Nothing leaves the page. */
import { Agent, createSession } from "./lib/agent.js";
import { loadConfig } from "./lib/config.js";
import { buildDataset } from "./lib/data.js";
import { demoInfo, runDemoTurn } from "./lib/demo.js";
import { MockModelClient } from "./lib/model/mock.js";
import { DEFAULT_CAPTURE } from "./lib/tracing.js";

const config = loadConfig({});
const dataset = buildDataset({ seed: config.seed, guestCount: config.guestCount });
const model = new MockModelClient();
const agentFor = (mode) => new Agent({ mode, model, dataset, config, capture: DEFAULT_CAPTURE });
const runtime = {
  config,
  dataset,
  model,
  sentry: { enabled: false, capture: DEFAULT_CAPTURE },
  agents: { before: agentFor("before"), after: agentFor("after") },
};
const sessions = new Map();

export const loadInfo = async () => ({ ...demoInfo(runtime), inBrowser: true });

export async function chat({ mode, message, sessionId }) {
  let session = sessions.get(sessionId);
  if (!session || session.mode !== mode) session = createSession(mode, { userId: "web-demo" });
  sessions.set(session.id, session);
  return runDemoTurn(runtime, session, message.trim());
}
