// Usage: node sheet.mjs <dir-of-svgs> <names.json> <out.png> [title]
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // NODE_PATH="$(npm root -g)"
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
const [dir, namesPath, out, title = "Unknot logo concepts"] = process.argv.slice(2);
const names = JSON.parse(readFileSync(namesPath, "utf8"));
const files = readdirSync(dir).filter((f) => f.endsWith(".svg")).sort();
const font = (f) => `data:font/woff2;base64,${readFileSync(join(process.env.FONTS, f)).toString("base64")}`;
const uri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const cells = files.map((f) => {
  const svg = readFileSync(join(dir, f), "utf8");
  const rev = svg.replaceAll("#1F2633", "#F8F5EE");
  const key = f.replace(".svg", "");
  return `<figure><div class="row">
    <div class="big"><img src="${uri(svg)}" width="128" height="128"></div>
    <div class="col">
      <div class="sizes"><img src="${uri(svg)}" width="64"><img src="${uri(svg)}" width="32"><img src="${uri(svg)}" width="16"></div>
      <div class="sizes rev"><img src="${uri(rev)}" width="64"><img src="${uri(rev)}" width="32"><img src="${uri(rev)}" width="16"></div>
      <div class="zoom"><canvas data-src="${uri(svg)}" width="16" height="16"></canvas><span>16 px ×4</span></div>
    </div></div>
    <figcaption><b>${key.slice(0, 2)}</b> ${names[key] ?? key}</figcaption></figure>`;
});
const html = `<!doctype html><html><head><style>
@font-face{font-family:F;src:url(${font("fraunces-ro.woff2")})} @font-face{font-family:P;src:url(${font("plex-500.woff2")})}
body{margin:0;background:#F8F5EE;color:#1F2633;font-family:P;padding:40px 48px;width:1760px;box-sizing:border-box}
h1{font-family:F;font-weight:500;font-size:40px;margin:0 0 6px;font-variation-settings:"opsz" 72} p{margin:0 0 28px;color:#545963;font-size:15px}
main{display:grid;grid-template-columns:repeat(5,1fr);gap:20px}
figure{margin:0;border:1px solid #DDD5C4;background:#FDFBF6;border-radius:4px;padding:16px}
.row{display:flex;gap:14px;align-items:flex-start}.col{display:flex;flex-direction:column;gap:8px}
.sizes{display:flex;gap:10px;align-items:center;padding:6px;border-radius:3px}.rev{background:#1F2633}
.zoom{display:flex;gap:8px;align-items:center;font-size:11px;color:#545963}
canvas{width:64px;height:64px;image-rendering:pixelated;border:1px solid #DDD5C4;background:#fff}
figcaption{margin-top:12px;font-size:14px}figcaption b{font-family:P;color:#545963;margin-right:6px}
</style></head><body><h1>${title}</h1><p>Each concept: 128 px, then 64 / 32 / 16 px on paper and reversed on ink, then the 16 px raster enlarged four times.</p><main>${cells.join("")}</main>
<script>
Promise.all([...document.querySelectorAll('canvas')].map(c=>new Promise(r=>{const i=new Image();i.onload=()=>{const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,16,16);x.drawImage(i,0,0,16,16);r()};i.src=c.dataset.src}))).then(()=>document.body.dataset.ready=1)
</script></body></html>`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1760, height: 800 }, deviceScaleFactor: 1 });
await page.setContent(html);
await page.waitForSelector("body[data-ready]");
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
