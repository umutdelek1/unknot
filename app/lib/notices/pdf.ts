// The settlement notice of one member as a PDF, built with pdf-lib in the browser: nothing is uploaded.
// The page follows DESIGN.md ("The Ledger"): paper ground, ink text, one green for closed amounts, Fraunces for
// the heading and figures, IBM Plex Sans for labels, IBM Plex Mono for amounts and signatures, hairline rules,
// the SETTLED stamp. No shadow, gradient, blur or image.
// Relative imports only, so node:test can load this file.

import fontkit from "@pdf-lib/fontkit";
import {
  concatTransformationMatrix,
  PDFDocument,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFFont,
  type PDFPage,
} from "pdf-lib";
import { explorerTxUrl } from "../explorer.ts";
import { EM_DASH, formatUnits } from "../format.ts";
import type { ClosedInvoice, MemberNotice } from "./model.ts";

/** The TrueType files under public/pdf-fonts (unwrapped from @fontsource by scripts/sync-fixtures.mjs). */
export const PDF_FONT_FILES = {
  serif: "fraunces-latin-500-normal.ttf",
  wordmark: "fraunces-latin-600-italic.ttf",
  sans: "ibm-plex-sans-latin-400-normal.ttf",
  sansBold: "ibm-plex-sans-latin-600-normal.ttf",
  mono: "ibm-plex-mono-latin-400-normal.ttf",
  monoBold: "ibm-plex-mono-latin-600-normal.ttf",
} as const;

export type FontLoader = (file: string) => Promise<Uint8Array>;

export interface NoticeContext {
  signature: string;
  roundAddress: string;
  clusterAddress: string;
  /** Chain time of the settlement, unix seconds; null prints "—". */
  settledAt: number | null;
  /** "devnet" or "localnet"; printed as read from the server's configuration. */
  network: string;
  /** Where the audit page lives, e.g. location.origin. */
  origin: string;
}

// DESIGN §3
const C = {
  paper: "#F4F0E6",
  raised: "#FBF8F1",
  rule: "#D8D0BE",
  ruleStrong: "#B9AE96",
  ink: "#1C1B19",
  muted: "#5E5A50",
  green: "#14532D",
} as const;
const color = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);

const W = 595.28;
const H = 841.89;
const M = 48;
const CW = W - 2 * M;
const FOOT = H - 70; // content ends above this (top-origin y)
const ROW = 32;

interface Fonts {
  serif: PDFFont;
  wordmark: PDFFont;
  sans: PDFFont;
  sansBold: PDFFont;
  mono: PDFFont;
  monoBold: PDFFont;
}

interface Pen {
  page: PDFPage;
}

const wide = (s: string, f: PDFFont, size: number, spacing = 0) => f.widthOfTextAtSize(s, size) + spacing * Math.max(0, [...s].length - 1);

/** Text with its baseline `top` points below the page's top edge. */
function put(p: Pen, s: string, x: number, top: number, f: PDFFont, size: number, col: string, o: { spacing?: number; align?: "left" | "right" | "center"; opacity?: number } = {}) {
  const spacing = o.spacing ?? 0;
  const width = wide(s, f, size, spacing);
  let at = o.align === "right" ? x - width : o.align === "center" ? x - width / 2 : x;
  const y = H - top;
  if (spacing === 0) {
    p.page.drawText(s, { x: at, y, font: f, size, color: color(col), opacity: o.opacity });
    return width;
  }
  for (const ch of s) {
    p.page.drawText(ch, { x: at, y, font: f, size, color: color(col), opacity: o.opacity });
    at += f.widthOfTextAtSize(ch, size) + spacing;
  }
  return width;
}

/** `s`, shortened with an ellipsis until it fits `max` points. */
function fit(s: string, f: PDFFont, size: number, max: number): string {
  if (f.widthOfTextAtSize(s, size) <= max) return s;
  let t = s;
  while (t.length > 1 && f.widthOfTextAtSize(`${t}…`, size) > max) t = t.slice(0, -1);
  return `${t}…`;
}

function line(p: Pen, x1: number, x2: number, top: number, col: string, weight = 0.75) {
  p.page.drawLine({ start: { x: x1, y: H - top }, end: { x: x2, y: H - top }, thickness: weight, color: color(col) });
}

function link(doc: PDFDocument, p: Pen, x: number, topBaseline: number, w: number, size: number, url: string) {
  const ref = doc.context.register(
    doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [x, H - topBaseline - 2, x + w, H - topBaseline + size],
      Border: [0, 0, 0],
      A: { Type: "Action", S: "URI", URI: PDFString.of(url) },
    }),
  );
  p.page.node.addAnnot(ref);
}

/** A long string cut into lines of at most `n` characters (signatures and URLs have no spaces to break at). */
const chunks = (s: string, n: number): string[] => Array.from({ length: Math.ceil(s.length / n) }, (_, i) => s.slice(i * n, (i + 1) * n));

/** DESIGN §7.4: two nested frames, mono 600 capitals, slight tilt. */
function stamp(p: Pen, f: PDFFont, label: string, cx: number, cyTop: number, degrees: number) {
  const size = 13;
  const spacing = 1.6;
  const tw = wide(label, f, size, spacing);
  const w = tw + 24;
  const h = 30;
  const a = (degrees * Math.PI) / 180;
  p.page.pushOperators(pushGraphicsState(), concatTransformationMatrix(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), cx, H - cyTop));
  const g = color(C.green);
  p.page.drawRectangle({ x: -w / 2, y: -h / 2, width: w, height: h, borderColor: g, borderWidth: 1.8, borderOpacity: 0.88 });
  p.page.drawRectangle({ x: -w / 2 + 3, y: -h / 2 + 3, width: w - 6, height: h - 6, borderColor: g, borderWidth: 0.6, borderOpacity: 0.88 });
  let at = -tw / 2;
  for (const ch of label) {
    p.page.drawText(ch, { x: at, y: -size * 0.35, font: f, size, color: g, opacity: 0.88 });
    at += f.widthOfTextAtSize(ch, size) + spacing;
  }
  p.page.pushOperators(popGraphicsState());
}

const label = (p: Pen, f: Fonts, s: string, x: number, top: number, o: { align?: "left" | "right" } = {}) =>
  put(p, s.toUpperCase(), x, top, f.sansBold, 7.5, C.muted, { spacing: 0.9, ...o });

function newPage(doc: PDFDocument, f: Fonts, first: boolean): Pen {
  const page = doc.addPage([W, H]);
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: color(C.paper) });
  const p = { page };
  put(p, "unknot", M, 58, f.wordmark, first ? 24 : 16, C.ink);
  label(p, f, "Settlement notice", W - M, first ? 54 : 56, { align: "right" });
  line(p, M, W - M, first ? 70 : 68, C.ink, 1);
  return p;
}

const COLS = [
  { key: "invoice", title: "Invoice", w: 96, align: "left" },
  { key: "party", title: "Counterparty", w: 148, align: "left" },
  { key: "before", title: "Before", w: 84, align: "right" },
  { key: "closed", title: "Closed", w: 84, align: "right" },
  { key: "left", title: "Remaining", w: 77, align: "right" },
] as const;

function tableHead(p: Pen, f: Fonts, top: number) {
  let x = M + 10;
  for (const c of COLS) {
    const right = c.align === "right";
    label(p, f, c.title, right ? x + c.w - 10 : x, top + 17, { align: right ? "right" : "left" });
    x += c.w;
  }
  line(p, M, W - M, top + 26, C.ink, 1);
}

function tableRow(p: Pen, f: Fonts, r: ClosedInvoice, top: number) {
  const base = top + 14;
  let x = M + 10;
  const cell = (i: number) => {
    const c = COLS[i]!;
    const left = x;
    x += c.w;
    return { left, right: left + c.w - 10, max: c.w - 14 };
  };
  const a = cell(0);
  put(p, fit(r.invoiceNo ?? EM_DASH, f.mono, 9, a.max), a.left, base, f.mono, 9, C.ink);
  const b = cell(1);
  put(p, fit(r.counterparty.name, f.sans, 9.5, b.max), b.left, base, f.sans, 9.5, C.ink);
  put(p, r.role === "debtor" ? "YOU OWE THIS INVOICE" : "YOU ARE OWED THIS INVOICE", b.left, base + 11, f.sansBold, 6.2, C.muted, { spacing: 0.6 });
  const amt = (i: number, v: bigint, col: string) => put(p, formatUnits(v), cell(i).right, base, f.mono, 9.5, col, { align: "right" });
  amt(2, r.before, C.ink);
  amt(3, r.x, C.green);
  amt(4, r.remaining, r.remaining === 0n ? C.muted : C.ink);
  if (r.remaining === 0n) put(p, "CLOSED IN FULL", W - M - 10, base + 11, f.sansBold, 6.2, C.green, { align: "right", spacing: 0.6 });
  else put(p, "STILL OUTSTANDING", W - M - 10, base + 11, f.sansBold, 6.2, C.muted, { align: "right", spacing: 0.6 });
}

function when(unix: number | null): string {
  if (unix === null) return EM_DASH;
  const iso = new Date(unix * 1000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

/** The PDF bytes of one member's notice. `loadFont` fetches a file of {@link PDF_FONT_FILES}. */
export async function buildNoticePdf(n: MemberNotice, ctx: NoticeContext, loadFont: FontLoader): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`Settlement notice, round ${n.roundNo}, ${n.member.name}`);
  doc.setProducer("Unknot");
  doc.setCreator("Unknot");
  const embed = async (file: string) => doc.embedFont(await loadFont(file), { subset: true });
  const f: Fonts = {
    serif: await embed(PDF_FONT_FILES.serif),
    wordmark: await embed(PDF_FONT_FILES.wordmark),
    sans: await embed(PDF_FONT_FILES.sans),
    sansBold: await embed(PDF_FONT_FILES.sansBold),
    mono: await embed(PDF_FONT_FILES.mono),
    monoBold: await embed(PDF_FONT_FILES.monoBold),
  };

  let p = newPage(doc, f, true);
  const pages = [p];

  // Heading and member
  put(p, "Settlement notice", M, 118, f.serif, 30, C.ink);
  put(p, fit(n.member.name, f.sans, 14, CW - 150), M, 144, f.sans, 14, C.ink);
  put(p, `VAT ${n.member.vat}`, M, 160, f.mono, 9, C.muted);
  stamp(p, f.monoBold, "SETTLED", W - M - 62, 122, 8);

  // Facts
  const facts: [string, string, boolean][] = [
    ["Round", `Round ${n.roundNo}`, false],
    ["Settled", when(ctx.settledAt), true],
    ["Network", `Solana ${ctx.network}`, false],
    ["Cluster", ctx.clusterAddress, true],
  ];
  facts.forEach(([k, v, mono], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = M + col * (CW / 2);
    const top = 192 + row * 34;
    label(p, f, k, x, top);
    put(p, v, x, top + 14, mono ? f.mono : f.sans, mono ? (v.length > 40 ? 7.4 : 9) : 10, C.ink);
  });

  // Figures
  const figTop = 270;
  line(p, M, W - M, figTop - 14, C.rule);
  const figs: [string, bigint | null, string][] = [
    ["Debt you owed, closed", n.closedAsDebtor, C.green],
    ["Debt owed to you, closed", n.closedAsSeller, C.green],
    ["Your net position", n.net, C.ink],
  ];
  figs.forEach(([k, v, col], i) => {
    const x = M + i * (CW / 3);
    label(p, f, k, x, figTop);
    put(p, formatUnits(v), x, figTop + 30, f.serif, 25, v === null ? C.muted : col);
  });
  put(p, `Budget ${formatUnits(n.budget)}   ·   Takes out ${formatUnits(n.takesOut)}`, M, figTop + 54, f.mono, 9, C.muted);
  line(p, M, W - M, figTop + 68, C.rule);

  // Ledger
  put(p, "Invoices closed in this round", M, figTop + 96, f.serif, 17, C.ink);
  let top = figTop + 110;
  const startTable = (page: Pen) => {
    page.page.drawRectangle({ x: M, y: H - top - 26, width: CW, height: 26, color: color(C.raised) });
    tableHead(page, f, top);
    top += 26;
  };
  startTable(p);
  if (n.rows.length === 0) {
    p.page.drawRectangle({ x: M, y: H - top - ROW, width: CW, height: ROW, color: color(C.raised) });
    put(p, "No invoice of this member was closed in this round.", M + 10, top + 20, f.sans, 10, C.muted);
    line(p, M, W - M, top + ROW, C.rule);
    top += ROW;
  }
  for (const r of n.rows) {
    if (top + ROW > FOOT) {
      p = newPage(doc, f, false);
      pages.push(p);
      top = 96;
      startTable(p);
    }
    p.page.drawRectangle({ x: M, y: H - top - ROW, width: CW, height: ROW, color: color(C.raised) });
    tableRow(p, f, r, top);
    line(p, M, W - M, top + ROW, C.rule);
    top += ROW;
  }

  // Transaction and links
  const txUrl = explorerTxUrl(ctx.signature);
  const auditUrl = `${ctx.origin}/audit?round=${ctx.roundAddress}`;
  const sigLines = chunks(ctx.signature, 88);
  const urlLines = chunks(txUrl, 88);
  const auditLines = chunks(auditUrl, 88);
  const need = 30 + (sigLines.length + urlLines.length + auditLines.length) * 11 + 52;
  if (top + 24 + need > FOOT) {
    p = newPage(doc, f, false);
    pages.push(p);
    top = 80;
  } else top += 24;
  label(p, f, "Settlement transaction", M, top);
  top += 14;
  for (const s of sigLines) {
    put(p, s, M, top, f.mono, 7.6, C.ink);
    top += 11;
  }
  top += 8;
  label(p, f, "Solana Explorer", M, top);
  top += 13;
  for (const s of urlLines) {
    const w = put(p, s, M, top, f.mono, 7.6, C.green);
    link(doc, p, M, top, w, 7.6, txUrl);
    top += 11;
  }
  top += 8;
  label(p, f, "Audit this round", M, top);
  top += 13;
  for (const s of auditLines) {
    const w = put(p, s, M, top, f.mono, 7.6, C.green);
    link(doc, p, M, top, w, 7.6, auditUrl);
    top += 11;
  }

  // Footer on every page
  pages.forEach((pg, i) => {
    line(pg, M, W - M, H - 52, C.rule);
    put(pg, fit(`Unknot · Round ${n.roundNo} · ${n.member.name}`, f.sans, 8, CW - 80), M, H - 38, f.sans, 8, C.muted);
    put(pg, `Page ${i + 1} of ${pages.length}`, W - M, H - 38, f.mono, 8, C.muted, { align: "right" });
    put(pg, "Read from the Solana accounts and the RoundSettled event of this round.", M, H - 26, f.sans, 8, C.muted);
  });

  return doc.save({ useObjectStreams: false });
}
