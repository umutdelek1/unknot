// Renders the PNG brand files, the favicon sources and the Open Graph image with the pre-installed Playwright Chromium.
// Usage: NODE_PATH="$(npm root -g)" node docs/brand/build/render.mjs <build-out-dir> <fonts-dir>
//   <build-out-dir>: output of build_logo.py; <fonts-dir>: fraunces-ro.woff2, plex-500.woff2 (Google Fonts, OFL).
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Playwright is installed globally (not an app dependency): run with NODE_PATH="$(npm root -g)".
const { chromium } = createRequire(import.meta.url)("playwright");
const [src, fonts] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const brand = join(root, "docs/brand");
const pub = join(root, "app/public/brand");
const appDir = join(root, "app/app");
mkdirSync(pub, { recursive: true });

const dataUri = (path, type) => `data:${type};base64,${readFileSync(path).toString("base64")}`;
const browser = await chromium.launch();

async function png(svgFile, width, height, out, background = "transparent") {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(
    `<html><body style="margin:0;background:${background}"><img src="${dataUri(join(src, svgFile), "image/svg+xml")}" width="${width}" height="${height}" style="display:block"></body></html>`,
  );
  await page.waitForFunction(() => document.images[0]?.complete);
  await page.screenshot({ path: out, omitBackground: background === "transparent", clip: { x: 0, y: 0, width, height } });
  await page.close();
}

// Brand set: SVG + PNG, in docs/brand and app/public/brand.
const lockupRatio = (() => {
  const vb = /viewBox="([^"]+)"/.exec(readFileSync(join(src, "unknot-lockup.svg"), "utf8"))[1].split(" ").map(Number);
  return vb[3] / vb[2];
})();
const set = [
  ["unknot-symbol.svg", 512, 512],
  ["unknot-symbol-reversed.svg", 512, 512],
  ["unknot-symbol-32.svg", 32, 32],
  ["unknot-symbol-16.svg", 16, 16],
  ["unknot-lockup.svg", 1200, Math.round(1200 * lockupRatio)],
  ["unknot-lockup-reversed.svg", 1200, Math.round(1200 * lockupRatio)],
];
for (const [file, w, h] of set) {
  const pngName = file.replace(".svg", ".png");
  await png(file, w, h, join(brand, pngName));
  copyFileSync(join(src, file), join(brand, file));
  copyFileSync(join(src, file), join(pub, file));
  copyFileSync(join(brand, pngName), join(pub, pngName));
}

// Next.js app router icon files: icon.svg (adapts to a dark browser chrome), apple-icon.png, favicon sources.
copyFileSync(join(src, "icon.svg"), join(appDir, "icon.svg"));
await png("tile-180.svg", 180, 180, join(appDir, "apple-icon.png"));
const ico = join(here, ".ico");
mkdirSync(ico, { recursive: true });
await png("tile-16.svg", 16, 16, join(ico, "16.png"));
await png("tile-32.svg", 32, 32, join(ico, "32.png"));
await png("tile-48.svg", 48, 48, join(ico, "48.png"));

// Open Graph / Twitter image.
const og = readFileSync(join(here, "og.html"), "utf8")
  .replace("FRAUNCES_RO", dataUri(join(fonts, "fraunces-ro.woff2"), "font/woff2"))
  .replace("PLEX_500", dataUri(join(fonts, "plex-500.woff2"), "font/woff2"))
  .replace("LOCKUP", dataUri(join(src, "unknot-lockup.svg"), "image/svg+xml"));
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.setContent(og);
await page.evaluate(() => document.fonts.ready);
await page.waitForFunction(() => [...document.images].every((i) => i.complete));
await page.screenshot({ path: join(appDir, "opengraph-image.png") });
copyFileSync(join(appDir, "opengraph-image.png"), join(appDir, "twitter-image.png"));
copyFileSync(join(appDir, "opengraph-image.png"), join(brand, "og-image.png"));
await browser.close();
console.log("rendered");
