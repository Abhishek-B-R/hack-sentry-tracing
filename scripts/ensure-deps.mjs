// Installs dependencies on first run so `npm start`, `npm run demo` and `npm test` work from a fresh clone.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`Node 22.18 or newer is required (found ${process.versions.node}). It runs the TypeScript sources directly.`);
  process.exit(1);
}

if (!existsSync("node_modules/@sentry/node/package.json")) {
  console.log("First run: installing dependencies...");
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npm, ["install", "--no-audit", "--no-fund"], { stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) {
    console.error("npm install failed. Fix the error above and run the command again.");
    process.exit(result.status ?? 1);
  }
}
