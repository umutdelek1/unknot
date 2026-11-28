#!/usr/bin/env node
// One-command local end-to-end run: validator + program + app + browser, then everything is shut down.
//
//   pnpm e2e:local                 `next build` (cached), then run the full flow
//   pnpm e2e:local -- --no-build   reuse the existing app/.next (it must match the current source)
//   SHOTS_DIR=docs/screenshots     (optional) save the browser screenshots
//
// Flow (app/e2e/run.mjs): new cluster → Round 1 → Fraud desk (4 attacks) → Round 2 honest closing → claims →
// Audit of both rounds. Needs target/deploy/unknot.so (`anchor build`), the Solana CLI's solana-test-validator
// and Playwright's Chromium. Everything runs against 127.0.0.1; no devnet, no key outside E2E_DIR.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(repo, "app");
const dir = process.env.E2E_DIR ?? mkdtempSync(join(tmpdir(), "unknot-e2e-"));
const port = process.env.E2E_APP_PORT ?? "3100";
const base = `http://127.0.0.1:${port}`;
const noBuild = process.argv.includes("--no-build");
const env = { ...process.env, E2E_DIR: dir };

const log = (m) => console.log(`[e2e:local] ${m}`);
let server;

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", env, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited with ${r.status}`);
}

function parseEnv(file) {
  const out = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
}

async function cleanup(failed) {
  if (server && server.exitCode === null) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
    try {
      process.kill(-server.pid, "SIGKILL");
    } catch {}
    log("app stopped");
  }
  spawnSync("node", [join(appDir, "scripts/local-chain.mjs"), "down"], { stdio: "inherit", env });
  if (failed) spawnSync("tail", ["-n", "60", join(dir, "validator.log")], { stdio: "inherit" });
  if (!process.env.E2E_DIR) rmSync(dir, { recursive: true, force: true });
}

let code = 1;
try {
  if (!existsSync(join(repo, "target/deploy/unknot.so"))) {
    log("target/deploy/unknot.so missing: anchor build");
    run("anchor", ["build", "--ignore-keys"], { cwd: repo });
  }
  if (!noBuild) {
    log("next build");
    run("pnpm", ["--filter", "@unknot/app", "build"], { cwd: repo });
  }

  log("starting validator");
  run("node", [join(appDir, "scripts/local-chain.mjs"), "up"]);

  log(`starting app on ${base}`);
  server = spawn("pnpm", ["exec", "next", "start", "-p", port, "-H", "127.0.0.1"], {
    cwd: appDir,
    env: { ...env, ...parseEnv(join(dir, "app.env")) },
    detached: true,
    stdio: ["ignore", "inherit", "inherit"],
  });
  const end = Date.now() + 60_000;
  for (;;) {
    if (server.exitCode !== null) throw new Error("next start exited early");
    if (await fetch(base).then((r) => r.ok, () => false)) break;
    if (Date.now() > end) throw new Error("app did not come up in 60 s");
    await new Promise((r) => setTimeout(r, 500));
  }

  log("running app/e2e/run.mjs");
  const r = spawnSync("node", ["e2e/run.mjs"], { cwd: appDir, stdio: "inherit", env: { ...env, E2E_BASE_URL: base } });
  code = r.status ?? 1;
} catch (e) {
  console.error(`[e2e:local] ${e.message}`);
} finally {
  await cleanup(code !== 0);
}
log(code === 0 ? "PASSED" : "FAILED");
process.exit(code);
