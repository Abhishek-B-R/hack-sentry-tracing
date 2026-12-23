// Builds dist-static/: the replay page and the demo, needing no server.
// The demo runs the real harness and tools in the browser on the scripted mock model.
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative } from "node:path";

const OUT = "dist-static";
// The mock build must never pick up a configured model or DSN from .env.
process.env.USE_MOCK_MODEL = "1";
process.env.SENTRY_DSN = "";

const put = (path, content) => {
  mkdirSync(dirname(join(OUT, path)), { recursive: true });
  writeFileSync(join(OUT, path), content);
};

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
for (const file of ["index.html", "app.js", "style.css"]) copyFileSync(join("web", file), join(OUT, file));
copyFileSync(join("web", "api.static.js"), join(OUT, "api.js"));
for (const file of ["replay.js", "replay.css", "trace.js", "theme.css", "icon.svg"]) copyFileSync(join("docs", file), join(OUT, file));
copyFileSync(join("docs", "index.html"), join(OUT, "replay.html"));

// Browser stand-ins for the three things the harness imports that only exist in Node.
const STUBS = {
  "node:crypto": ["node-crypto.js", "export const randomUUID = () => globalThis.crypto.randomUUID();\n"],
  "node:fs": ["node-fs.js", "export const existsSync = () => false;\n"],
  "@sentry/node": [
    "sentry.js",
    `const span = { setAttribute() {}, setAttributes() {}, setStatus() {}, spanContext: () => ({ traceId: "" }) };
export const startSpan = (_options, run) => run(span);
export const startNewTrace = (run) => run();
export const withIsolationScope = (run) => run();
export const getActiveSpan = () => undefined;
export const getClient = () => undefined;
export const setConversationId = () => {};
export const setUser = () => {};
export const captureException = () => {};
export const init = () => {};
export const flush = async () => true;
`,
  ],
};
for (const [, [file, source]] of Object.entries(STUBS)) put(join("lib", "stubs", file), source);

const sources = readdirSync("src", { recursive: true }).filter(
  (file) => file.endsWith(".ts") && !["server.ts", "cli.ts", "bench.ts", "runtime.ts", "model/openaiCompatible.ts"].includes(file.replaceAll("\\", "/")),
);
for (const file of sources) {
  const target = join("lib", file.replace(/\.ts$/, ".js"));
  let code = stripTypeScriptTypes(readFileSync(join("src", file), "utf8"));
  code = code.replace(/(from\s+)"([^"]+)"/g, (_match, from, specifier) => {
    if (specifier.startsWith(".")) return `${from}"${specifier.replace(/\.ts$/, ".js")}"`;
    const stub = STUBS[specifier];
    if (!stub) throw new Error(`${file} imports "${specifier}", which has no browser stand-in`);
    return `${from}"./${relative(dirname(target), join("lib", "stubs", stub[0])).replaceAll("\\", "/")}"`;
  });
  put(target, code);
}

// Screenshots the post links to.
if (existsSync(join("docs", "shots"))) cpSync(join("docs", "shots"), join(OUT, "shots"), { recursive: true });

// Replay data: a published real run if there is one, otherwise a fresh mock run that the page labels as such.
if (existsSync(join("docs", "results.json"))) {
  copyFileSync(join("docs", "results.json"), join(OUT, "results.json"));
} else {
  const { createRuntime } = await import("../src/runtime.ts");
  const { runBench } = await import("../src/bench.ts");
  const { TASKS } = await import("../src/tasks.ts");
  const runtime = createRuntime({ environment: "static-build" });
  const rows = await runBench(runtime, { modes: ["before", "after"], tasks: TASKS, repeat: 1, delayMs: 0 });
  const meta = {
    startedAt: new Date().toISOString(),
    model: runtime.model.model,
    provider: runtime.model.provider,
    isMockModel: runtime.model.isMock,
    sentryEnabled: false,
    guestCount: runtime.config.guestCount,
    seed: runtime.config.seed,
    prices: null,
    repeat: 1,
  };
  // Same name as a real run so the page finds it first. meta.isMockModel is what labels it.
  put("results.json", `${JSON.stringify({ meta, rows })}\n`);
}

put(
  "_headers",
  "/*\n  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n",
);
console.log(`Built ${OUT}/`);
