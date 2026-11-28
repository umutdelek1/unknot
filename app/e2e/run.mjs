#!/usr/bin/env node
// End-to-end run in a real browser against a running app + chain (local validator or devnet):
// new cluster → 10 invoices → Round 1 (automatic €0 budgets → Solve → Settle → claims) → Round 2 (budgets of 10 % of
// the remaining debt, faucet, deposits → Solve → the four Fraud desk attacks, each refused by the program with the screen's
// numbers unchanged → honest Settle → claims).
// Round 1 must close €33,000 with no cash; Round 2 €37,900 with €15,400 of cash (S1 takes out €3,100, L €13,500,
// the vault ends at 0). The rope graph's closing and the liquidity slider are checked against
// reference-models/demo_expected.json. After each round's claims, the public audit page (/audit) must show all 9
// checks verified (round 1 again after round 2, rebuilt backwards). After round 2 one member downloads the zip of Peppol
// Invoice Responses and the settlement-notice PDF from the round screen; both are checked against the reference vectors.
// Chain state is read through the app's own RPC proxy.
//
//   E2E_BASE_URL=http://localhost:3100 node e2e/run.mjs        (SHOTS_DIR=... saves 1440x900 screenshots)
// Needs Playwright (pre-installed in the cloud container). The app and chain are started separately
// (scripts/local-chain.mjs up; next start with $E2E_DIR/app.env).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const shots = process.env.SHOTS_DIR;
if (shots) mkdirSync(shots, { recursive: true });

const demo = JSON.parse(readFileSync(new URL("../../reference-models/demo_expected.json", import.meta.url), "utf8"));
const EUR = 1_000_000n;
const units = (eur) => (BigInt(eur) * EUR).toString();

// CLAUDE.md / DESIGN §10: words the interface and README never use.
const FORBIDDEN = /\b(first|private|pseudonymous|anonymous|provably optimal|unrivaled|revolutionary|seamless|magic)\b|peppol (integrated|certified)|legally final|mica compliant/i;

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


/** Ropes of the rope graph against the reference: how much is still outstanding on each invoice after `rounds` rounds. */
async function ropeChecks(rounds) {
  const x = demo.invoices.map((inv, i) => demo.round1.x_eur[i] + (rounds >= 2 ? demo.round2.x_eur[i] : 0));
  const left = demo.invoices.map((inv, i) => inv.amount_eur - x[i]);
  // React Flow draws edges only after it has measured the nodes: wait for the ropes instead of racing the layout.
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="rope"]').length > 0, null, { timeout: 15_000 }).catch(() => {});
  const ropes = await page.locator('[data-testid="rope"]').evaluateAll((els) => els.map((e) => ({ remaining: e.getAttribute("data-remaining"), closed: e.getAttribute("data-closed") })));
  check(ropes.length === 10, `rope graph draws 10 ropes after round ${rounds} (got ${ropes.length})`);
  check(JSON.stringify(ropes.map((r) => r.remaining).sort()) === JSON.stringify(left.map(units).sort()), `rope amounts after round ${rounds} equal the reference`);
  const closed = left.filter((v) => v === 0).length;
  check(ropes.filter((r) => r.closed === "true").length === closed, `${closed} ropes are closed (dashed trace) after round ${rounds}`);
  check((await page.locator('[data-testid="rope-seal"]').count()) === 5, "five company seals");
}

/** Moves the slider with the keyboard and compares both figures with the vectors. */
async function sliderChecks(vectors, label) {
  const slider = page.locator('[data-testid="slider"]');
  await slider.scrollIntoViewIfNeeded();
  await slider.focus();
  const badge = (await page.locator('[data-testid="simulation-badge"]').innerText()).toLowerCase();
  check(badge.includes("simulation") && badge.includes("nothing is written on-chain"), "slider says it is a simulation and nothing is written on-chain");
  for (const v of vectors) {
    await slider.press("Home");
    for (let i = 0; i < v.pct; i++) await slider.press("ArrowRight");
    const ok = await page
      .waitForFunction(
        ([c, k]) =>
          document.querySelector('[data-testid="slider-closed"]')?.getAttribute("data-units") === c &&
          document.querySelector('[data-testid="slider-cash"]')?.getAttribute("data-units") === k,
        [v.closed, v.cash],
        { timeout: 5_000 },
      )
      .then(() => true, () => false);
    const got = await page.evaluate(() => [document.querySelector('[data-testid="slider-closed"]')?.getAttribute("data-units"), document.querySelector('[data-testid="slider-cash"]')?.getAttribute("data-units")]);
    check(ok, `slider at ${v.pct}% (${label}): debt closed ${v.closed}, cash ${v.cash} (got ${got.join(" / ")})`);
  }
}

/** A real 1440x900 screenshot with the slider in view. */
async function shotSliderView(name) {
  await page.locator('[data-testid="liquidity"]').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 200));
  await page.waitForTimeout(300);
  if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
  await page.evaluate(() => window.scrollTo(0, 0));
}

/**
 * DESIGN §7.11: the public audit page recomputes the round from chain (accounts, MemberRounds, events, a fresh
 * solver run on the input rebuilt backwards). Every one of its 9 rows must be verified, and the AUDITED seal shown.
 */
async function auditChecks(roundAddress, label, name) {
  await page.goto(`${base}/audit?round=${roundAddress}`);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="audit-row"]').length === 9, null, { timeout: 90_000 });
  const rows = await page.locator('[data-testid="audit-row"]').evaluateAll((els) => els.map((e) => ({ id: e.getAttribute("data-check"), status: e.getAttribute("data-status") })));
  const notGreen = rows.filter((r) => r.status !== "pass");
  check(rows.length === 9 && notGreen.length === 0, `audit of ${label}: all 9 rows verified${notGreen.length ? ` (not verified: ${notGreen.map((r) => `${r.id}=${r.status}`).join(", ")})` : ""}`);
  check(await page.locator('[data-testid="audited-seal"]').isVisible(), `audit of ${label}: AUDITED seal shown`);
  if (shots && name) {
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(shots, `${name}-1440x900.png`) });
    await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  }
}

const fixtureDir = new URL("../../packages/ubl/fixtures/demo/", import.meta.url);
const fixtures = JSON.parse(readFileSync(new URL("manifest.json", fixtureDir), "utf8"));
/** The invoice number written in demo invoice `i` (inv-XX-*.xml). */
function invoiceNumber(i) {
  const file = readdirSync(fixtureDir).find((f) => f.startsWith(`inv-${String(i).padStart(2, "0")}-`));
  return /<cbc:ID>([^<]+)<\/cbc:ID>/.exec(readFileSync(new URL(file, fixtureDir), "utf8"))[1];
}
const eur2 = (n) => `${n}.00`;

/**
 * SPEC Could + Should: per member, a zip of Peppol BIS Invoice Responses (UBL ApplicationResponse, PD) and a settlement
 * notice PDF, both built in the browser from chain data. Member `id` takes both from the settled round 2 screen.
 */
async function noticeDownloads(id, name, settleSig) {
  const dir = mkdtempSync(join(tmpdir(), "unknot-notices-"));
  const section = page.locator('[data-testid="notices-section"]');
  await section.scrollIntoViewIfNeeded();
  const text = await section.innerText();
  check(text.includes("Peppol BIS 3 UBL compatible"), 'notices section says "Peppol BIS 3 UBL compatible"');
  check(!/certified|integrated/i.test(text) && !FORBIDDEN.test(text), "notices section claims no Peppol certification or integration");
  check(/nothing is uploaded/i.test(text), "notices section says nothing is uploaded");
  check((await page.locator('[data-testid="notices"] tbody tr').count()) === 5, "one notices row per member");

  // What the reference says round 2 closed for this member: invoices with x2 > 0 where it is debtor or creditor.
  const mine = demo.invoices.flatMap((inv, i) => {
    const x2 = demo.round2.x_eur[i];
    if (x2 <= 0 || (inv.debtor !== id && inv.creditor !== id)) return [];
    const before = inv.amount_eur - demo.round1.x_eur[i];
    return [{ i, no: invoiceNumber(i), role: inv.debtor === id ? "as-debtor" : "as-seller", x2, before, remaining: before - x2 }];
  });
  const row = page.locator('[data-testid="notices"] tbody tr', { hasText: name });
  check((await row.getAttribute("data-count")) === String(mine.length) && (await row.getAttribute("data-files")) === String(mine.length), `${name}: ${mine.length} closed invoices, one response file each (from chain, as the reference says)`);

  // ---- zip of Invoice Responses ----
  const [zipDl] = await Promise.all([page.waitForEvent("download"), row.locator('[data-testid="download-responses"]').click()]);
  const zipPath = join(dir, zipDl.suggestedFilename());
  await zipDl.saveAs(zipPath);
  check(/^unknot-round-2-.*-invoice-responses\.zip$/.test(zipDl.suggestedFilename()), `zip file name (${zipDl.suggestedFilename()})`);
  const t = spawnSync("unzip", ["-t", zipPath], { encoding: "utf8" });
  check(t.status === 0 && /No errors detected/.test(t.stdout), "the zip passes unzip -t");
  const extracted = join(dir, "responses");
  spawnSync("unzip", ["-q", zipPath, "-d", extracted]);
  const paths = spawnSync("unzip", ["-Z1", zipPath], { encoding: "utf8" }).stdout.split("\n").filter(Boolean).sort();
  check(JSON.stringify(paths) === JSON.stringify(mine.map((m) => `${m.role}/${m.no}.xml`).sort()), `zip holds exactly ${mine.length} files: ${paths.join(", ")}`);
  for (const m of mine) {
    const xml = readFileSync(join(extracted, m.role, `${m.no}.xml`), "utf8");
    const part = m.remaining > 0;
    const ok =
      xml.includes("<cbc:ResponseCode>PD</cbc:ResponseCode>") &&
      xml.includes(`<cbc:ID>${m.no}</cbc:ID>`) &&
      xml.includes(`Settlement transaction (Solana signature): ${settleSig}`) &&
      xml.includes(`EUR ${eur2(m.x2)} of EUR ${eur2(m.before)} outstanding`) &&
      xml.includes("urn:fdc:peppol.eu:poacc:bis:invoice_response:3") &&
      (part
        ? xml.includes(">PPD</cbc:StatusReasonCode>") && xml.includes(`Remaining outstanding: EUR ${eur2(m.remaining)}`)
        : !xml.includes("PPD") && !xml.includes("Remaining outstanding"));
    check(ok, `${m.no}: PD, signature as reference, ${part ? `partial, remaining EUR ${eur2(m.remaining)} in the note` : "closed in full"}`);
  }
  check(mine.some((m) => m.remaining > 0) && mine.some((m) => m.remaining === 0) || mine.length < 2, "the member's set covers a partial close and a full close (when it has both)");
  // Schematron + XSD, when the validator tools are installed (scripts/validate-invoice-responses.sh setup).
  const refs = process.env.UNKNOT_REFS ?? join(homedir(), "unknot-refs");
  if (existsSync(join(refs, "schematron-tools/saxon.jar"))) {
    const v = spawnSync(new URL("../../scripts/validate-invoice-responses.sh", import.meta.url).pathname, [extracted], { encoding: "utf8" });
    check(v.status === 0, `UBL ApplicationResponse XSD and Peppol T111 Schematron accept every file${v.status === 0 ? "" : `: ${v.stdout}${v.stderr}`}`);
  } else log("skip XSD/Schematron validation: run scripts/validate-invoice-responses.sh setup");

  // ---- settlement notice PDF ----
  const [pdfDl] = await Promise.all([page.waitForEvent("download"), row.locator('[data-testid="download-notice"]').click()]);
  const pdfPath = join(dir, pdfDl.suggestedFilename());
  await pdfDl.saveAs(pdfPath);
  const bytes = readFileSync(pdfPath);
  check(bytes.subarray(0, 5).toString() === "%PDF-" && /^unknot-round-2-.*-settlement-notice\.pdf$/.test(pdfDl.suggestedFilename()), `notice is a PDF (${pdfDl.suggestedFilename()}, ${bytes.length} bytes)`);
  const pdfText = spawnSync("pdftotext", ["-layout", pdfPath, "-"], { encoding: "utf8" });
  if (pdfText.error) log("skip PDF text checks: pdftotext not installed");
  else {
    const p = pdfText.stdout;
    const ev = (n) => `€${Number(n).toLocaleString("en-IE")}`;
    const debtorSum = mine.filter((m) => m.role === "as-debtor").reduce((a, m) => a + m.x2, 0);
    const sellerSum = mine.filter((m) => m.role === "as-seller").reduce((a, m) => a + m.x2, 0);
    const want = [name, "Round 2", settleSig, "/audit?round=", "explorer.solana.com/tx/", ev(debtorSum), ev(sellerSum), ...mine.flatMap((m) => [m.no, ev(m.x2), ev(m.before), ev(m.remaining)])];
    const lacking = want.filter((w) => !p.replace(/\s+/g, "").includes(String(w).replace(/\s+/g, "")));
    check(lacking.length === 0, `notice PDF carries the member, round, every invoice with before/closed/remaining, both sums, signature and links${lacking.length ? ` (missing: ${lacking.join(", ")})` : ""}`);
    check(!FORBIDDEN.test(p), "no forbidden word in the PDF");
    if (shots) {
      spawnSync("pdftoppm", ["-r", "110", "-png", "-singlefile", pdfPath, join(shots, "notice-pdf")]);
    }
  }
  // DESIGN §13.1: the section in one 1440x900 view.
  await page.evaluate(() => window.scrollTo(0, document.querySelector('[data-testid="notices-section"]').getBoundingClientRect().top + window.scrollY - 24));
  await page.waitForTimeout(400);
  if (shots) await page.screenshot({ path: join(shots, "round-2-notices-1440x900.png") });
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** Fraud desk (DESIGN §7.10): the attack buttons are shut, with a countdown, while funding is open. */
async function fraudDeskShutDuringFunding() {
  await page.locator('[data-testid="fraud-countdown"]').waitFor({ timeout: 15_000 });
  const ready = await page.locator('[data-testid="fraud-status"]').getAttribute("data-ready");
  check(ready === "false", "Fraud desk is not ready while funding is open");
  for (const id of ["claim", "overbudget", "ineligible", "duplicate"]) {
    check(await page.locator(`[data-testid="attack-${id}-button"]`).isDisabled(), `attack "${id}" is disabled during funding (countdown shown)`);
  }
}

/** What the round screen shows that a refused transaction must not change. */
async function roundNumbers() {
  return {
    figure: await page.locator('[data-testid="figure"]').getAttribute("data-units"),
    caption: await page.locator('[data-testid="figure-caption"]').innerText(),
    budgets: await page.locator('[data-testid="budgets"] tbody').innerText(),
    preview: await page.locator('[data-testid="preview"] tbody').innerText(),
  };
}

/** The four attacks of SPEC "Saldırı paneli", in the order of the demo: each is refused with its own program error. */
async function fraudDeskAttacks() {
  const attacks = [
    ["claim", "WrongPayoutAccount"],
    ["overbudget", "BudgetDeficit"],
    ["ineligible", "NotYetEligible"],
    ["duplicate", "DuplicateInvoice"],
  ];
  await page.waitForFunction(() => document.querySelector('[data-testid="fraud-status"]')?.getAttribute("data-ready") === "true", null, { timeout: 30_000 });
  check(await page.locator('[data-testid="attempt-count"]').getAttribute("data-count") === "0", "Fraud desk starts with no attempts");
  const before = await roundNumbers();
  for (const [i, [id, name]] of attacks.entries()) {
    const button = page.locator(`[data-testid="attack-${id}-button"]`);
    check(await button.isEnabled(), `attack "${id}" is enabled once funding has closed`);
    await button.click();
    await page.waitForFunction((a) => document.querySelector(`[data-testid="attack-${a}"]`)?.getAttribute("data-error"), id, { timeout: 90_000 });
    const row = page.locator(`[data-testid="attack-${id}"]`);
    check((await row.locator('[data-testid="attack-error"]').innerText()) === name, `attack ${i + 1} (${id}) is refused with ${name}`);
    check((await row.locator('[data-stamp="rejected"]').count()) === 1, `${name}: REJECTED stamp`);
    const proof = row.locator('[data-testid="attack-proof"]');
    check((await proof.getAttribute("data-recorded")) === "true" && (await proof.locator("a").getAttribute("href"))?.includes("/tx/"), `${name}: the refused transaction is on chain with an Explorer link`);
    check((await row.locator('[data-testid="attack-unchanged"]').getAttribute("data-same")) === "true", `${name}: chain shows the round figures unchanged`);
    check(JSON.stringify(await roundNumbers()) === JSON.stringify(before), `${name}: the round screen's numbers did not change`);
    check((await page.locator('[data-testid="attempt-count"]').getAttribute("data-count")) === String(i + 1), `Fraud desk counts ${i + 1} refused attempt(s)`);
  }
  check((await page.locator('[data-testid="fraud-figures"]').getAttribute("data-same")) === "true", "Fraud desk: round figures unchanged after all four attempts");
  check((await page.locator('[data-stamp="rejected"]').count()) === 4, "four REJECTED stamps");
  // Red only where the program refused: no red outside the desk's rows.
  check((await page.locator('[data-testid="fraud-desk"] [data-stamp="rejected"]').count()) === 4, "all REJECTED stamps sit in the Fraud desk");
  const deskText = await page.locator('[data-testid="fraud-desk"]').innerText();
  check(!FORBIDDEN.test(deskText), "no forbidden word in the Fraud desk, results included");
  await shot("fraud-desk", true);
  // DESIGN §13.5: the whole card, heading to the last row, in one 1440x900 view.
  await page.evaluate(() => window.scrollTo(0, document.querySelector('[data-testid="fraud-desk"]').getBoundingClientRect().top + window.scrollY - 24));
  await page.waitForTimeout(500);
  if (shots) await page.screenshot({ path: join(shots, "fraud-desk-1440x900.png") });
  await page.evaluate(() => window.scrollTo(0, 0));
  // Simulation without recording writes nothing: untick, attempt again, expect "Simulated".
  await page.locator('[data-testid="fraud-record"]').uncheck();
  await page.locator('[data-testid="attack-duplicate-button"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="attack-duplicate"] [data-testid="attack-proof"]')?.getAttribute("data-recorded") === "false", null, { timeout: 60_000 });
  check(((await page.locator('[data-testid="attack-duplicate"] [data-testid="attack-proof"]').innerText()).startsWith("Simulated")), "unticked: the attempt is only simulated (no transaction link)");
  await page.locator('[data-testid="fraud-record"]').check();
  check(JSON.stringify(await roundNumbers()) === JSON.stringify(before), "the round screen's numbers are still the same");
  // The fake invoice of attack 3 was vetoed: ten ropes remain, so the honest closing below is the reference's.
  await ropeChecks(1);
}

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
  await fraudDeskShutDuringFunding();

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
  // The closing plays on the rope graph (500 + 300 ms per cycle, 150 ms between), then the figure counts up (600 ms).
  const graph = page.locator('[data-testid="rope-graph"]');
  await graph.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="rope-graph"]')?.getAttribute("data-state") === "done", null, { timeout: 30_000 });
  check(Number(await graph.getAttribute("data-cycles")) >= 1, "round 1 closes in at least one cycle (decomposed from the RoundSettled event)");
  await page.waitForTimeout(900); // the figure counts for 600 ms
  const settled = await page.locator('[data-testid="figure"]').getAttribute("data-units");
  check(settled === "33000000000", `settled round closed €33,000 on chain (got ${settled})`);
  check((await page.locator('[data-testid="figure"]').innerText()) === "€33,000", "big figure reads €33,000");
  check((await page.locator('[data-testid="figure-caption"]').innerText()).includes("no cash at all"), "closed with no cash at all");
  await shot("round-settled", true);
  await page.screenshot({ path: shots ? join(shots, "round-1-settled-1440x900.png") : undefined });
  await ropeChecks(1);
  await sliderChecks(demo.slider_single_round_from_scratch.map((v) => ({ pct: v.budget_pct, closed: units(v.closed_eur), cash: units(v.cash_eur) })), "round 1");
  await shotSliderView("round-1-slider-1440x900");

  await page.getByRole("button", { name: "Claim for all members" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="budgets"] tbody tr')].every((r) => r.getAttribute("data-claimed") === "true"), null, { timeout: 60_000 });
  log("all 5 claims done");
  await shot("round-claimed", true);
  const round1Address = await page.locator('[data-testid="round-id"]').getAttribute("data-round");
  check((await page.locator('[data-testid="round-audit-link"]').getAttribute("href")) === `/audit?round=${round1Address}`, '"Audit this round" link inside the round screen points at this round');
  check((await page.locator('[data-testid="notices"] tbody tr').count()) === 5, "round 1 settled: the notices table lists the five members");
  // The Audit link in the navigation carries the round on screen.
  check((await page.locator('[data-testid="nav-audit"]').getAttribute("href")) === `/audit?round=${round1Address}`, "Audit link from the round screen points at this round");
  await auditChecks(round1Address, "round 1", "audit-round-1");

  // ---- Round 2: budgets of 10 % of the remaining debt, tEURC from the faucet, deposits, Solve, Settle, claims ----
  await page.goto(base + "/");
  const open2 = page.getByRole("button", { name: "Open round" });
  await open2.waitFor({ timeout: 30_000 });
  for (let i = 0; i < 60 && !(await open2.isEnabled()); i++) await page.waitForTimeout(500);
  await open2.click();
  await page.waitForURL("**/round/next");
  const budgetInputs = page.locator('[data-testid="budget-input"]');
  await budgetInputs.first().waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="budget-input"]').length === 5 && document.querySelector('[data-testid="next-total"]')?.getAttribute("data-units") !== "");
  const defaults = (await budgetInputs.evaluateAll((els) => els.map((e) => e.value))).map(Number);
  const expectedBudgets = demo.members.map((m) => demo.round2.budgets_eur[m]);
  check(JSON.stringify(defaults) === JSON.stringify(expectedBudgets), `default budgets are 10% of the remaining debt: ${expectedBudgets.join(", ")} (got ${defaults.join(", ")})`);
  check((await page.locator('[data-testid="next-total"]').getAttribute("data-units")) === units(demo.round2.vault_in_eur), "budgets add up to €16,600");
  await shot("round-2-budgets", true);
  if (shots) await page.screenshot({ path: join(shots, "round-2-budgets-1440x900.png") });
  // An amount above what the member owes is refused on the screen before anything is sent.
  await budgetInputs.nth(3).fill("5"); // L owes nothing
  check(await page.getByRole("button", { name: "Fund wallets and open round" }).isDisabled(), "a budget above the cap disables the action");
  await budgetInputs.nth(3).fill("0");
  await page.getByRole("button", { name: "Fund wallets and open round" }).click();
  await page.waitForURL("**/round", { timeout: 90_000 });
  log("round 2 opened with funded wallets");
  await page.waitForFunction(
    (expected) => {
      const cells = [...document.querySelectorAll('[data-testid="budgets"] tbody tr')].map((r) => r.querySelectorAll("td")[0]?.textContent?.replace(/[€,]/g, "").trim() ?? "");
      return cells.length === 5 && JSON.stringify(cells.map(Number).sort((a, b) => a - b)) === JSON.stringify(expected);
    },
    [...expectedBudgets].sort((a, b) => a - b),
    { timeout: 60_000 },
  );
  log("5 budgets deposited (€16,600)");
  await shot("round-2-funding");
  const solve2 = page.getByRole("button", { name: "Solve", exact: true });
  await solve2.waitFor({ timeout: 60_000 });
  await solve2.click();
  await page.locator('[data-testid="preview"]').waitFor({ timeout: 30_000 });
  check((await page.locator('[data-testid="figure"]').getAttribute("data-units")) === units(demo.round2.closed_eur), "round 2 solver preview closes €37,900");
  check((await page.locator('[data-testid="figure-caption"]').innerText()).includes("€15,400"), "preview uses €15,400 of cash");
  check((await page.locator('[data-testid="preview"] tbody tr').count()) === 6, "round 2 preview touches 6 invoices");
  await ropeChecks(1);
  await shot("round-2-preview", true);
  // Round 2 is funded with real budgets: try to break it before the honest closing.
  await fraudDeskAttacks();
  log("four attacks refused; the round is unchanged");
  await page.getByRole("button", { name: "Settle in one transaction" }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="round-status"]')?.textContent?.includes("Settled"), null, { timeout: 60_000 });
  await page.waitForFunction(() => document.querySelector('[data-testid="rope-graph"]')?.getAttribute("data-state") === "done", null, { timeout: 30_000 });
  check(Number(await page.locator('[data-testid="rope-graph"]').getAttribute("data-cycles")) >= 1, "round 2 closes in cycles, some of them through the vault");
  await page.waitForTimeout(900);
  check((await page.locator('[data-testid="figure"]').getAttribute("data-units")) === units(demo.round2.closed_eur), "settled round 2 closed €37,900 on chain");
  check((await page.locator('[data-testid="figure"]').innerText()) === "€37,900", "big figure reads €37,900");
  check((await page.locator('[data-testid="figure-caption"]').innerText()).includes("closed with €15,400 of cash"), "closed with €15,400 of cash");
  await ropeChecks(2);
  const remaining2 = await page.locator('[data-testid="rope"]').evaluateAll((els) => els.reduce((n, e) => n + BigInt(e.getAttribute("data-remaining")), 0n).toString());
  check(remaining2 === units(199_000 - demo.total_closed_eur), `€${199_000 - demo.total_closed_eur} outstanding after both rounds, read from the ropes`);
  await shot("round-2-settled", true);
  if (shots) await page.screenshot({ path: join(shots, "round-2-settled-1440x900.png") });
  // At 10 % the slider reproduces the round that was just settled: same budgets, same closing, same cash.
  await sliderChecks([{ pct: 10, closed: units(demo.round2.closed_eur), cash: units(demo.round2.cash_used_eur) }], "round 2 = its own budgets");
  const slider2 = page.locator('[data-testid="slider"]');
  await slider2.focus();
  await slider2.press("Home");
  for (let i = 0; i < 30; i++) await slider2.press("ArrowRight");
  await page.waitForFunction((min) => BigInt(document.querySelector('[data-testid="slider-closed"]')?.getAttribute("data-units") || "0") > BigInt(min), units(demo.round2.closed_eur), { timeout: 5_000 }).then(
    () => check(true, "at 30 % the slider closes more than this round did: more cash, more debt closed"),
    () => fail("at 30 % the slider should close more than €37,900"),
  );
  await page.waitForTimeout(600);
  await shotSliderView("round-2-slider-1440x900");

  const takes = await page.locator('[data-testid="budgets"] tbody tr').evaluateAll((rows) => rows.map((r) => r.querySelectorAll("td")[2]?.textContent?.trim()));
  check(takes.includes("€3,100") && takes.includes("€13,500") && takes.filter((t) => t === "€0").length === 3, `S1 takes out €3,100, L €13,500, the others nothing (got ${takes.join(", ")})`);
  await page.getByRole("button", { name: "Claim for all members" }).click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="budgets"] tbody tr')].every((r) => r.getAttribute("data-claimed") === "true"), null, { timeout: 60_000 });
  log("all 5 round 2 claims done");
  const s1 = fixtures.companies.find((c) => c.id === "S1");
  const settleSig = (await page.locator('p:has-text("Settlement transaction") a[href*="/tx/"]').getAttribute("href")).match(/\/tx\/([1-9A-HJ-NP-Za-km-z]+)/)[1];
  await noticeDownloads("S1", s1.name, settleSig);
  log("S1 downloaded the Invoice Responses zip and the settlement notice PDF");
  // The vault is empty: €16,600 went in, €16,600 came out.
  const roundAddress = await page.locator('[data-testid="round-id"]').getAttribute("data-round");
  const cfg = await (await page.request.get(base + "/api/sandbox/config")).json();
  const { deriveVaultAddress } = await import("@unknot/client");
  const vault = (await deriveVaultAddress(roundAddress, cfg.mint));
  const bal = await (await page.request.post(base + "/api/rpc", { data: { jsonrpc: "2.0", id: 1, method: "getTokenAccountBalance", params: [vault, { commitment: "confirmed" }] } })).json();
  check(bal.result?.value?.amount === "0", `the round 2 vault ends at 0 (got ${bal.result?.value?.amount ?? JSON.stringify(bal.error)})`);
  await shot("round-2-claimed", true);
  await auditChecks(roundAddress, "round 2", "audit");
  // The same round by (cluster, round number) through the form.
  const clusterAddress = await page.evaluate(() => JSON.parse(localStorage.getItem("unknot:sandbox:v1") ?? "{}").cluster);
  await page.goto(`${base}/audit`);
  await page.locator('[data-testid="audit-input-cluster"]').fill(clusterAddress);
  await page.locator('[data-testid="audit-input-n"]').fill("2");
  await page.getByRole("button", { name: "Audit this round" }).click();
  await page.waitForFunction((r) => document.querySelector('[data-testid="audit-round"]')?.getAttribute("data-round") === r && document.querySelectorAll('[data-testid="audit-row"]').length === 9, roundAddress, { timeout: 90_000 });
  check(true, "audit by (cluster, round 2) resolves to the round 2 address");
  // Round 1 again, now rebuilt backwards from the state after round 2 (plan 6c).
  await auditChecks(round1Address, "round 1 after round 2", null);

  // DESIGN §13.4: with the chain unreadable no figure may be invented; every number turns into "—".
  for (const path of ["/", "/round", "/round/next", `/audit?round=${roundAddress}`]) {
    await page.goto(base + path);
    await page.waitForTimeout(path.startsWith("/audit") ? 6000 : 1500);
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
  await page.goto(`${base}/audit?round=${roundAddress}`);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="audit-row"]').length === 9, null, { timeout: 30_000 });
  const greyRows = await page.locator('[data-testid="audit-row"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-status")));
  check(greyRows.every((st) => st === "unknown"), `audit rows are all "unknown" (grey) when the chain cannot be read (got ${greyRows.join(", ")})`);
  check((await page.locator('[data-testid="audited-seal"]').count()) === 0, "no AUDITED seal without chain data");
  check(await page.locator('[data-testid="audit-notice"]').isVisible(), "audit page shows the paper-sunk notice");
} catch (e) {
  fail(String(e));
  await shot("failure", true);
}
if (errors.length) log(`browser errors: ${errors.slice(0, 5).join(" | ")}`);
await browser.close();
log(process.exitCode ? "FAILED" : "PASSED");
