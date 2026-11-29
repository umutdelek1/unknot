// Screenshots of the masthead with the new lockup, from the dev server's fixture screens.
// Usage: NODE_PATH="$(npm root -g)" node docs/brand/build/masthead.mjs [--base http://localhost:3000] [--out docs/brand]
import { createRequire } from "node:module";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const arg = (n, f) => (process.argv.indexOf(`--${n}`) > 0 ? process.argv[process.argv.indexOf(`--${n}`) + 1] : f);
const base = arg("base", "http://localhost:3000");
const out = arg("out", "docs/brand");
const browser = await chromium.launch();
const shot = async (path, file, { width = 1440, motion = "reduce", at, clipH = 76 } = {}) => {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2, reducedMotion: motion });
  await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  if (at !== undefined) {
    // Pause the untie animation at a fraction of its 600 ms, to show the knot half undone.
    await page.evaluate((t) => document.getAnimations().filter((a) => /logo-/.test(a.animationName)).forEach((a) => { a.pause(); a.currentTime = t; }), at);
  } else await page.waitForTimeout(900);
  await page.screenshot({ path: join(out, file), clip: { x: 0, y: 0, width, height: clipH } });
  await page.close();
};
await shot("/dev/fixtures/cluster", "masthead-1440.png");
await shot("/dev/fixtures/cluster?lang=tr", "masthead-1440-tr.png");
await shot("/dev/fixtures/cluster", "masthead-390.png", { width: 390, clipH: 108 });
for (const [t, f] of [[0, "untie-0.png"], [300, "untie-300ms.png"], [600, "untie-600ms.png"]]) {
  await shot("/dev/fixtures/cluster", `masthead-${f}`, { motion: "no-preference", at: t, width: 480 });
}
await browser.close();
console.log("ok");
