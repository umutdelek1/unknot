#!/usr/bin/env node
// Screenshots of every development fixture screen (app/dev/fixtures), for the design baseline and acceptance checks.
// Needs the dev server (`pnpm --filter @unknot/app dev`); fixtures do not exist in a production build.
//
//   node scripts/design-screenshots.mjs [--base http://localhost:3000] [--out ../docs/design/baseline] [--only id,id]
//
// Writes <id>-<w>x<h>.png (English) and <id>-1440x900-tr.png (Turkish), full page, plus report.json: for every shot the
// layout shifts (Layout Instability API, with the shifted elements), horizontal overflow and the page height.

import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Playwright is installed globally (not an app dependency), so it is resolved through require (NODE_PATH).
const { chromium } = createRequire(import.meta.url)("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const base = arg("base", "http://localhost:3000");
const out = resolve(arg("out", join(here, "../../docs/design/baseline")));
const only = arg("only", "")?.split(",").filter(Boolean) ?? [];

const SCREENS = [
  "welcome",
  "cluster-upload",
  "cluster",
  "round-1-closing",
  "round-1-settled",
  "round-2-budgets",
  "round-2-slider",
  "round-2-settled",
  "fraud-desk",
  "audit",
  "loading",
  "error",
  "devnet-slow",
  "start-over",
].filter((s) => only.length === 0 || only.includes(s));

const SHOTS = [
  { w: 1440, h: 900, lang: "en" },
  { w: 1280, h: 800, lang: "en" },
  { w: 390, h: 844, lang: "en" },
  { w: 1440, h: 900, lang: "tr" },
];

/** Extra wait after the fixture is ready: count-ups (600 ms), stamps, the rope closing (~1 s per cycle). */
const SETTLE_MS = { "round-1-closing": 6000, "devnet-slow": 6000, loading: 2500 };

// Collects layout shifts from the first paint on, with the elements that moved.
const OBSERVE = () => {
  window.__shifts = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (e.hadRecentInput) continue;
      window.__shifts.push({
        t: Math.round(e.startTime),
        value: Number(e.value.toFixed(4)),
        sources: (e.sources ?? []).map((s) => {
          const n = s.node;
          const el = n && n.nodeType === 1 ? n : n?.parentElement;
          const id = el
            ? `${el.tagName.toLowerCase()}${el.dataset?.testid ? `[data-testid=${el.dataset.testid}]` : ""}${el.id ? `#${el.id}` : ""}${el.className && typeof el.className === "string" ? `.${el.className.trim().split(/\s+/).slice(0, 4).join(".")}` : ""}`
            : "(text)";
          const text = (el?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
          return { el: id, text, from: s.previousRect && { y: Math.round(s.previousRect.y), h: Math.round(s.previousRect.height), w: Math.round(s.previousRect.width) }, to: s.currentRect && { y: Math.round(s.currentRect.y), h: Math.round(s.currentRect.height), w: Math.round(s.currentRect.width) } };
        }),
      });
    }
  }).observe({ type: "layout-shift", buffered: true });
};

const browser = await chromium.launch();
mkdirSync(out, { recursive: true });
const report = [];
for (const id of SCREENS) {
  for (const shot of SHOTS) {
    const context = await browser.newContext({ viewport: { width: shot.w, height: shot.h }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.addInitScript(OBSERVE);
    const url = `${base}/dev/fixtures/${id}${shot.lang === "tr" ? "?lang=tr" : ""}`;
    const started = Date.now();
    await page.goto(url, { waitUntil: "load" });
    let state = "timeout";
    try {
      await page.waitForFunction(() => /^(ready|failed)/.test(document.documentElement.dataset.fixture ?? ""), null, { timeout: 45_000 });
      state = await page.evaluate(() => document.documentElement.dataset.fixture);
    } catch {
      // reported below
    }
    await page.evaluate(() => document.fonts.ready);
    // The dev server's own badge is not part of the app.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.waitForTimeout(SETTLE_MS[id] ?? 1500);
    const metrics = await page.evaluate(() => ({
      shifts: window.__shifts,
      cls: Number(window.__shifts.reduce((s, e) => s + e.value, 0).toFixed(4)),
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      height: document.documentElement.scrollHeight,
      // PLAN G.3.6: one primary (green) action per screen.
      greenButtons: document.querySelectorAll("button.bg-green-ink:not(:disabled)").length,
    }));
    const name = `${id}-${shot.w}x${shot.h}${shot.lang === "tr" ? "-tr" : ""}.png`;
    await page.screenshot({ path: join(out, name), fullPage: true });
    report.push({ id, shot: name, state, ms: Date.now() - started, ...metrics });
    console.log(`${name.padEnd(36)} ${String(state).padEnd(8)} CLS ${metrics.cls}  overflow-x ${metrics.overflowX}px  height ${metrics.height}px  green ${metrics.greenButtons}`);
    await context.close();
  }
}
await browser.close();
// A partial run (--only) updates its own shots in an existing report and keeps the others.
const reportPath = join(out, "report.json");
const previous = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, "utf8")) : [];
const merged = [...previous.filter((r) => !report.some((n) => n.shot === r.shot)), ...report].sort((a, b) => a.shot.localeCompare(b.shot));
writeFileSync(reportPath, `${JSON.stringify(merged, null, 2)}\n`);
