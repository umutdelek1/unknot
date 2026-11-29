// node review.mjs <out-dir-of-build> <out.png> [title]
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // NODE_PATH="$(npm root -g)"
import { readFileSync } from "node:fs";
import { join } from "node:path";
const [dir, out, title = "Review"] = process.argv.slice(2);
const f = (n) => readFileSync(join(dir, n), "utf8");
const uri = (s) => `data:image/svg+xml;base64,${Buffer.from(s).toString("base64")}`;
const sym = f("unknot-symbol.svg"), s32 = f("unknot-symbol-32.svg"), s16 = f("unknot-symbol-16.svg");
const rev = (s) => s.replaceAll("#1F2633", "#F8F5EE");
const bgs = [["paper", "#F8F5EE"], ["desk", "#DCD6C8"], ["ink", "#1F2633"], ["white", "#FFFFFF"], ["black", "#000000"]];
const row = ([name, bg]) => {
  const dark = name === "ink" || name === "black";
  const c = (s) => (dark ? rev(s) : s);
  return `<div class="row" style="background:${bg}"><span style="color:${dark ? "#F8F5EE" : "#545963"}">${name}</span>
  <img src="${uri(c(sym))}" width="180"><img src="${uri(c(sym))}" width="64"><img src="${uri(c(s32))}" width="32"><img src="${uri(c(s16))}" width="16">
  <img src="${uri(c(f("unknot-lockup.svg")))}" height="44"><img src="${uri(c(f("unknot-lockup.svg")))}" height="22"></div>`;
};
const zoom = [["16", s16, 16], ["32", s32, 32], ["64 master at 16", sym, 16], ["64 master at 32", sym, 32]]
  .map(([l, s, n]) => `<figure><canvas data-src="${uri(s)}" data-n="${n}" width="${n}" height="${n}" style="width:${n * 6}px;height:${n * 6}px"></canvas><figcaption>${l} px ×6</figcaption></figure>`).join("");
const html = `<!doctype html><body style="margin:0;padding:32px;background:#F8F5EE;font:14px sans-serif;color:#1F2633;width:1336px">
<h2 style="margin:0 0 16px;font-family:serif">${title}</h2>
<div style="display:flex;gap:24px;align-items:flex-end;margin-bottom:24px"><img src="${uri(sym)}" width="512" style="border:1px solid #DDD5C4"><div style="display:flex;flex-direction:column;gap:20px"><img src="${uri(f("unknot-lockup.svg"))}" width="760"><div style="display:flex;gap:16px">${zoom}</div></div></div>
${bgs.map(row).join("")}
<style>.row{display:flex;gap:28px;align-items:center;padding:18px 24px}.row span{width:60px}canvas{image-rendering:pixelated;border:1px solid #DDD5C4}figure{margin:0}figcaption{font-size:12px;color:#545963}</style>
<script>Promise.all([...document.querySelectorAll('canvas')].map(c=>new Promise(r=>{const i=new Image();i.onload=()=>{const n=+c.dataset.n,x=c.getContext('2d');x.fillStyle='#F8F5EE';x.fillRect(0,0,n,n);x.drawImage(i,0,0,n,n);r()};i.src=c.dataset.src}))).then(()=>document.body.dataset.ready=1)</script></body>`;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
await p.setContent(html); await p.waitForSelector("body[data-ready]");
await p.screenshot({ path: out, fullPage: true }); await b.close();
