// Run against an already-started app. No Solana validator or devnet connection is needed.
// E2E_BASE_URL=http://localhost:3100 node --test app/e2e/ui-preferences.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { getClusterEncoder, SANDBOX_ROLES, UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const base = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const shots = process.env.SHOTS_DIR;
if (shots) mkdirSync(shots, { recursive: true });

async function openPage(t, reducedMotion = "no-preference", path = "/", configure) {
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], "no browser exceptions or hydration errors"));
  await page.route("**/api/sandbox/config", (route) => route.fulfill({
    json: {
      program: "11111111111111111111111111111111", relayer: "11111111111111111111111111111111",
      mint: "11111111111111111111111111111111", network: "devnet", relayerLamports: null, relayerLow: false,
    },
  }));
  await configure?.(page);
  await page.goto(new URL(path, base).href);
  return page;
}

test("language changes across screens and persists after reload without a URL change", async (t) => {
  const page = await openPage(t);
  const english = page.getByRole("button", { name: "EN", exact: true });
  const turkish = page.getByRole("button", { name: "TR", exact: true });
  const knot = page.getByTestId("welcome-knot");

  await page.getByRole("heading", { name: "Untie supply-chain debt." }).waitFor();
  assert.equal(await english.getAttribute("aria-pressed"), "true");
  await page.locator('[data-testid="welcome-knot"][data-motion="enabled"]').waitFor();
  // The preview graph settles out of its knot in about 1.5 s: five seals, ten ropes, every amount pill placed.
  await page.locator('[data-testid="welcome-knot"][data-settled="true"]').waitFor({ timeout: 5_000 });
  assert.equal(await knot.locator('[data-testid="rope"]').count(), 10);
  assert.equal(await knot.locator("[data-label]").count(), 10);
  if (shots) await page.screenshot({ path: join(shots, "welcome-en-1440x900.png"), animations: "disabled" });

  const originalURL = page.url();
  await turkish.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Tedarik zinciri borçlarını çöz." }).waitFor();
  assert.equal(await turkish.getAttribute("aria-pressed"), "true");
  assert.equal(await english.getAttribute("aria-pressed"), "false");
  assert.equal(await page.locator("html").getAttribute("lang"), "tr");
  assert.equal(page.url(), originalURL);
  await turkish.blur();
  if (shots) await page.screenshot({ path: join(shots, "welcome-tr-1440x900.png"), animations: "disabled" });

  await page.reload();
  await page.getByRole("heading", { name: "Tedarik zinciri borçlarını çöz." }).waitFor();
  assert.equal(await turkish.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("html").getAttribute("lang"), "tr");
  assert.equal(await knot.getAttribute("data-motion"), "still");
  await page.getByTestId("nav-audit").click();
  await page.getByRole("heading", { name: "Bu turu denetle" }).waitFor();
  await english.click();
  await page.getByRole("heading", { name: "Audit this round" }).waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
});

test("reduced motion displays the settled preview graph immediately", async (t) => {
  const page = await openPage(t, "reduce");
  await page.getByRole("heading", { name: "Untie supply-chain debt." }).waitFor();
  const knot = page.getByTestId("welcome-knot");
  assert.equal(await knot.getAttribute("data-motion"), "still");
  assert.equal(await page.locator(".logo-knot").evaluate((path) => getComputedStyle(path).display), "none");
  assert.equal(await page.locator(".logo-line").evaluate((path) => getComputedStyle(path).animationName), "none");
  await page.locator('[data-testid="welcome-knot"][data-settled="true"]').waitFor();
  assert.equal(await knot.getAttribute("data-motion"), "still");
  assert.equal(await knot.locator('[data-testid="rope-seal"]').count(), 5);
  assert.equal(await knot.locator('[data-testid="rope"]').count(), 10);
  assert.equal(await knot.locator("[data-label]").count(), 10);
});

test("Start over supports Cancel and resets locally from Audit", async (t) => {
  const cluster = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
  const program = UNKNOT_PROGRAM_ADDRESS;
  const clockAddress = "SysvarC1ock11111111111111111111111111111111";
  const other = "11111111111111111111111111111111";
  const clusterData = getClusterEncoder().encode({
    operator: other, mint: other, tokenProgram: other,
    eligibilityDelayS: 15n, minWindowS: 15n, roundCounter: 1n, activeRound: 1n, bump: 1,
  });
  const clockData = Buffer.alloc(40);
  clockData.writeBigInt64LE(1_750_000_000n, 32);
  const account = (owner, bytes) => ({
    owner, lamports: 1, data: [Buffer.from(bytes).toString("base64"), "base64"],
    executable: false, rentEpoch: 0, space: bytes.length,
  });
  const accounts = new Map([
    [cluster, account(program, clusterData)],
    [clockAddress, account(other, clockData)],
  ]);
  const initial = {
    "unknot:sandbox:v1": JSON.stringify({
      version: 1, cluster,
      members: Object.fromEntries(SANDBOX_ROLES.map((role) => [role, { admin: "01".repeat(32), ops: "02".repeat(32) }])),
    }),
    "unknot:sandbox:token:v1": JSON.stringify({ cluster, token: "fixture-token" }),
    "unknot:sandbox:meta:v1": JSON.stringify({ cluster, invoices: {}, txs: [] }),
    "unknot:language": "tr",
    "another-app": "keep",
  };
  const writes = [];
  let polls = 0;
  const page = await openPage(t, "no-preference", "/audit", async (page) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript((values) => {
      if (sessionStorage.getItem("another-app")) return;
      for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
      sessionStorage.setItem("another-app", "keep");
      sessionStorage.setItem("unknot:welcome-knot-played", "1");
      document.cookie = "other=keep";
    }, initial);
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/api\//.test(request.url()) && !request.url().endsWith("/api/rpc")) writes.push(request.url());
    });
    await page.route("**/api/rpc", (route) => {
      const { id, method, params } = route.request().postDataJSON();
      const context = { slot: 1 };
      let result;
      if (method === "getMultipleAccounts") {
        polls += 1;
        result = { context, value: params[0].map((key) => accounts.get(key) ?? null) };
      } else if (method === "getProgramAccounts") {
        result = params[1]?.withContext ? { context, value: [] } : [];
      } else if (method === "getAccountInfo") {
        result = { context, value: null };
      } else {
        writes.push(method);
        return route.abort();
      }
      return route.fulfill({ json: { jsonrpc: "2.0", id, result } });
    });
  });

  const trigger = page.getByRole("button", { name: "Baştan başla", exact: true });
  const dialog = page.getByRole("dialog", { name: "Yeni bir demo başlatılsın mı?" });
  await trigger.waitFor();
  await page.reload();
  await trigger.click();
  await dialog.getByText("Açık bir tur var; test token'ları kasada kalır.").waitFor();
  await dialog.getByText(cluster, { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("link", { name: "Explorer" }).getAttribute("href"),
    `https://explorer.solana.com/address/${cluster}?cluster=devnet`);
  await dialog.getByRole("button", { name: "Adresi kopyala" }).click();
  await dialog.getByText("Adres kopyalandı.").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), cluster);

  const readLocal = () => page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
  await dialog.getByRole("button", { name: "Vazgeç" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await readLocal(), initial);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("unknot:welcome-knot-played")), "1");
  assert.equal(await trigger.evaluate((button) => button === document.activeElement), true);
  assert.equal(new URL(page.url()).pathname, "/audit");

  await page.evaluate(() => { window.startOverDocument = true; });
  await trigger.click();
  if (shots) await page.screenshot({ path: join(shots, "start-over-1440x900.png"), animations: "disabled" });
  await dialog.getByRole("button", { name: "Baştan başla", exact: true }).click();
  await page.getByRole("heading", { name: "Tedarik zinciri borçlarını çöz." }).waitFor();
  await trigger.waitFor({ state: "hidden" });
  assert.equal(new URL(page.url()).pathname, "/");
  assert.equal(await page.evaluate(() => window.startOverDocument), true);
  assert.equal(await page.locator("html").getAttribute("lang"), "tr");
  assert.deepEqual(await readLocal(), { "unknot:language": "tr", "another-app": "keep" });
  assert.equal(await page.evaluate(() => sessionStorage.getItem("another-app")), "keep");
  assert.match(await page.evaluate(() => document.cookie), /other=keep/);
  await page.locator('[data-testid="welcome-knot"][data-motion="enabled"]').waitFor();
  const afterReset = polls;
  await new Promise((resolve) => setTimeout(resolve, 3500));
  assert.equal(polls, afterReset, "cluster polling stops after reset");
  assert.deepEqual(writes, [], "reset issues no chain writes");
});
