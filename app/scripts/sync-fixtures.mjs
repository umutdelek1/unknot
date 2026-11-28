#!/usr/bin/env node
// Copies the 10 demo UBL invoices (packages/ubl/fixtures/demo) into public/demo-ubl so the browser
// can fetch them: the sandbox's "Create new cluster" parses these files and sends them on chain.
// The copy is generated (git-ignored); the fixtures stay the single source.

import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const from = join(here, "../../packages/ubl/fixtures/demo");
const to = join(here, "../public/demo-ubl");

rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
console.log(`demo-ubl: ${readdirSync(to).length} files copied to public/demo-ubl`);

// The settlement-notice PDF embeds the interface's own typefaces (DESIGN §4), fetched by the browser from
// public/pdf-fonts. pdf-lib's fontkit cannot subset WOFF, so each @fontsource WOFF1 file is unwrapped to the
// plain TrueType (sfnt) it contains. Generated and git-ignored; the @fontsource packages are the source (SIL OFL).
const FONTS = [
  ["fraunces", "fraunces-latin-500-normal"],
  ["fraunces", "fraunces-latin-600-italic"],
  ["ibm-plex-sans", "ibm-plex-sans-latin-400-normal"],
  ["ibm-plex-sans", "ibm-plex-sans-latin-600-normal"],
  ["ibm-plex-mono", "ibm-plex-mono-latin-400-normal"],
  ["ibm-plex-mono", "ibm-plex-mono-latin-600-normal"],
];

/** WOFF 1.0 → sfnt: inflate each table, lay them out 4-byte aligned behind a fresh table directory. */
function woffToSfnt(woff) {
  const v = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (v.getUint32(0) !== 0x774f4646) throw new Error("not a WOFF 1.0 file");
  const flavor = v.getUint32(4);
  const n = v.getUint16(12);
  const tables = [];
  for (let i = 0; i < n; i++) {
    const at = 44 + i * 20;
    const [offset, comp, orig, sum] = [8, 12, 16, 20].map((d) => v.getUint32(at + d - 4));
    const raw = woff.subarray(offset, offset + comp);
    const data = comp < orig ? inflateSync(raw) : raw;
    if (data.length !== orig) throw new Error("WOFF table length mismatch");
    tables.push({ tag: woff.subarray(at, at + 4), sum, data });
  }
  let pow = 1, log = 0;
  while (pow * 2 <= n) (pow *= 2), log++;
  const head = 12 + 16 * n;
  const size = tables.reduce((t, x) => t + ((x.data.length + 3) & ~3), head);
  const out = new Uint8Array(size);
  const o = new DataView(out.buffer);
  o.setUint32(0, flavor);
  o.setUint16(4, n);
  o.setUint16(6, pow * 16);
  o.setUint16(8, log);
  o.setUint16(10, n * 16 - pow * 16);
  let at = head;
  tables.forEach((t, i) => {
    out.set(t.tag, 12 + i * 16);
    o.setUint32(12 + i * 16 + 4, t.sum);
    o.setUint32(12 + i * 16 + 8, at);
    o.setUint32(12 + i * 16 + 12, t.data.length);
    out.set(t.data, at);
    at += (t.data.length + 3) & ~3;
  });
  return out;
}

const fontsTo = join(here, "../public/pdf-fonts");
rmSync(fontsTo, { recursive: true, force: true });
mkdirSync(fontsTo, { recursive: true });
for (const [pkg, name] of FONTS) {
  const woff = readFileSync(join(here, "../node_modules/@fontsource", pkg, "files", `${name}.woff`));
  writeFileSync(join(fontsTo, `${name}.ttf`), woffToSfnt(new Uint8Array(woff)));
}
console.log(`pdf-fonts: ${FONTS.length} files written to public/pdf-fonts`);
