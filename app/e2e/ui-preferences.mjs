// Run against an already-started app. No Solana validator or devnet connection is needed.
// E2E_BASE_URL=http://localhost:3100 node --test app/e2e/ui-preferences.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const base = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const shots = process.env.SHOTS_DIR;
if (shots) mkdirSync(shots, { recursive: true });

async function openPage(t, reducedMotion = "no-preference") {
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
  await page.goto(base);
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
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="welcome-knot"] path')]
    .every((path) => path.getAttribute("d") === path.getAttribute("data-resting-path")));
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

test("reduced motion displays the final rope illustration immediately", async (t) => {
  const page = await openPage(t, "reduce");
  await page.getByRole("heading", { name: "Untie supply-chain debt." }).waitFor();
  const knot = page.getByTestId("welcome-knot");
  assert.equal(await knot.getAttribute("data-motion"), "still");
  assert.equal(await page.locator(".logo-knot").evaluate((path) => getComputedStyle(path).display), "none");
  assert.equal(await page.locator(".logo-line").evaluate((path) => getComputedStyle(path).animationName), "none");
  assert.equal(await knot.locator("g").count(), 5);
  const ropes = await knot.locator("path").evaluateAll((paths) =>
    paths.map((path) => [path.getAttribute("d"), path.getAttribute("data-resting-path")]));
  assert.equal(ropes.length, 4);
  for (const [path, resting] of ropes) assert.equal(path, resting);
});
