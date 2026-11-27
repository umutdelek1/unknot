#!/usr/bin/env node
// End-to-end run in a real browser against a running app + chain (local validator or devnet):
// new cluster → 10 invoices → open round → automatic €0 budgets → Solve → Settle → claims.
// Round 1 must close €33,000 with no cash. Chain state is checked through the app's own RPC proxy.
//
//   E2E_BASE_URL=http://localhost:3100 node e2e/run.mjs        (SHOTS_DIR=... saves 1440x900 screenshots)
// Needs Playwright (pre-installed in the cloud container). The app and chain are started separately
// (scripts/local-chain.mjs up; next start with $E2E_DIR/app.env).

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const shots = process.env.SHOTS_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const log = (m) => console.log(`[e2e] ${m}`);
const fail = (m) => {
  console.error(`[e2e] FAIL: ${m}`);
  process.exitCode = 1;
};
const check = (cond, m) => (cond ? log(`ok   ${m}`) : fail(m));

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const shot = async (name, full = false) => shots && (await page.screenshot({ path: join(shots, `${name}.png`), fullPage: full }));

try {
  await page.goto(base);
  await page.getByRole("button", { name: "Create new cluster" }).click();
  log("creating cluster");
  await page.locator('[data-testid="setup-progress"] [data-step]').first().waitFor();
  await page.waitForFunction(() => {
    const steps = [...document.querySelectorAll('[data-testid="setup-progress"] [data-step]')];
    return steps.length === 16 && steps.every((s) => s.getAttribute("data-status") === "done");
  }, null, { timeout: 120_000 });
  log("16 setup steps done");
  // The page reads chain every 3 s: wait for the figure instead of racing the poll.
  await page.waitForFunction(() => document.querySelector('[data-testid="outstanding"]')?.getAttribute("data-units") !== "0", null, { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="accounts"] li').length === 5 && document.querySelectorAll('[data-testid="ledger"] tbody tr, table tbody tr').length > 0, null, { timeout: 30_000 });
  const outstanding = await page.locator('[data-testid="outstanding"]').getAttribute("data-units");
  check(outstanding === "199000000000", `outstanding is €199,000 from chain (got ${outstanding})`);
  check((await page.locator('[data-testid="accounts"] li').count()) === 5, "five account cards");
  await shot("cluster-setup", true);

  // Eligibility countdown, then Open round.
  const openBtn = page.getByRole("button", { name: "Open round" });
  await openBtn.waitFor({ timeout: 30_000 });
  for (let i = 0; i < 120 && !(await openBtn.isEnabled()); i++) await page.waitForTimeout(500); // eligibility countdown (chain clock)
  check(await openBtn.isEnabled(), "Open round is enabled once invoices are eligible");
  await shot("cluster", true);
  await page.screenshot({ path: shots ? join(shots, "cluster-1440x900.png") : undefined });
  await openBtn.click();
  await page.waitForURL("**/round");
  log("round opened");

  // Funding is automatic; wait for the budgets table to show 5 deposits, then the funding window to close.
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="budgets"] tbody tr')].filter((r) => r.querySelectorAll("td")[0]?.textContent?.includes("€")).length === 5, null, { timeout: 60_000 });
  log("5 budgets deposited");
  await shot("round-funding");
  const solve = page.getByRole("button", { name: "Solve", exact: true });
  await solve.waitFor({ timeout: 60_000 });
  await solve.click();
  await page.locator('[data-testid="preview"]').waitFor({ timeout: 30_000 });
  const previewUnits = await page.locator('[data-testid="figure"]').getAttribute("data-units");
  check(previewUnits === "33000000000", `solver preview closes €33,000 (got ${previewUnits})`);
  check((await page.locator('[data-testid="preview"] tbody tr').count()) === 6, "preview touches 6 invoices");
  await shot("round-preview", true);
  await page.getByRole("button", { name: "Settle in one transaction" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="round-status"]')?.textContent?.includes("Settled"), null, { timeout: 60_000 });
  await page.waitForTimeout(900); // the figure counts for 600 ms
  const settled = await page.locator('[data-testid="figure"]').getAttribute("data-units");
  check(settled === "33000000000", `settled round closed €33,000 on chain (got ${settled})`);
  check((await page.locator('[data-testid="figure"]').innerText()) === "€33,000", "big figure reads €33,000");
  check((await page.locator('[data-testid="figure-caption"]').innerText()).includes("no cash at all"), "closed with no cash at all");
  await shot("round-settled", true);
  await page.screenshot({ path: shots ? join(shots, "round-1440x900.png") : undefined });

  await page.getByRole("button", { name: "Claim for all members" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="budgets"] tbody tr')].every((r) => r.getAttribute("data-claimed") === "true"), null, { timeout: 60_000 });
  log("all 5 claims done");
  await shot("round-claimed", true);

  // DESIGN §13.4: with the chain unreadable no figure may be invented; every number turns into "—".
  const FORBIDDEN = /\b(first|private|pseudonymous|anonymous|provably optimal|unrivaled|revolutionary|seamless|magic)\b|peppol (integrated|certified)|legally final|mica compliant/i;
  for (const path of ["/", "/round"]) {
    await page.goto(base + path);
    await page.waitForTimeout(1500);
    const text = await page.locator("body").innerText();
    check(!FORBIDDEN.test(text), `no forbidden word on ${path}`);
  }
  await page.route("**/api/rpc", (route) => route.abort());
  await page.goto(base + "/");
  await page.waitForFunction(() => document.querySelector('[data-testid="outstanding"]')?.textContent?.trim() === "—", null, { timeout: 20_000 });
  check(true, 'cluster figure reads "—" when the chain cannot be read');
  check(await page.getByText("Devnet is slow to answer").isVisible(), "RPC strip shown (ink on paper-sunk, not red)");
  await page.goto(base + "/round");
  await page.waitForFunction(() => document.querySelector("main")?.textContent?.includes("Reading the ledger"), null, { timeout: 20_000 });
  check(true, 'round screen shows "Reading the ledger…" instead of figures when the chain cannot be read');
} catch (e) {
  fail(String(e));
  await shot("failure", true);
}
if (errors.length) log(`browser errors: ${errors.slice(0, 5).join(" | ")}`);
await browser.close();
log(process.exitCode ? "FAILED" : "PASSED");
