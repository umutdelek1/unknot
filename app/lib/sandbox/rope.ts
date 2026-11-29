// Rope graph maths (DESIGN §7.8). Pure functions: geometry, thickness and the playback plan of the closing
// animation. No I/O and no DOM, so node:test can load this file. Every amount comes from chain data (accounts and
// the RoundSettled event); nothing here knows a demo figure.

import type { ClosingCycle } from "@unknot/client";

/** DESIGN §7.8 / §9 timings, in ms. One place to change them. */
export const INK_MS = 500;
export const THIN_MS = 300;
export const GAP_MS = 150;

export interface Point {
  x: number;
  y: number;
}

/** Ratio remaining / largest remaining in [0, 1]; 0 when there is nothing to compare with. */
export function ratio(remaining: bigint, largest: bigint): number {
  if (largest <= 0n || remaining <= 0n) return 0;
  const r = remaining >= largest ? 1000n : (remaining * 1000n) / largest;
  return Number(r) / 1000;
}

/** DESIGN §7.8: stroke width in px = 2 + 8 × (remaining / largest remaining). */
export function ropeWidth(remaining: bigint, largest: bigint): number {
  return 2 + 8 * ratio(remaining, largest);
}

/** Slack in [0, 1]: inversely proportional to the remaining amount. A rope with much debt is taut, with little it hangs loose. */
export function ropeSlack(remaining: bigint, largest: bigint): number {
  return 1 - ratio(remaining, largest);
}

export const SEAL_RADIUS = 28;
/** Ropes stop at the rim of the seal. */
const RIM = SEAL_RADIUS + 4;
/** Sideways offset that keeps a pair of opposite ropes apart. */
const SEPARATION = 16;
/** Taut ropes still hang a little; the loosest hang this much (px). */
const SAG_TAUT = 3;
const SAG_LOOSE = 44;

export interface Rope {
  /** SVG path (cubic bezier) from the debtor's rim to the seller's rim. */
  d: string;
  /** The four points of that bezier (start, two controls, end); `bezierAt` reads any point of the rope from them. */
  pts: readonly [Point, Point, Point, Point];
  /** Where the 3 px dot at the seller's end sits. */
  tip: Point;
  /** Point on the curve for the amount label (t = 0.5). */
  mid: Point;
}

/**
 * A rope between two seal centres. The curve bows to the right of its direction (so two opposite invoices between
 * the same companies do not lie on top of each other) and hangs down by `slack`.
 */
export function ropeGeometry(from: Point, to: Point, slack: number): Rope {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const p0 = { x: from.x + ux * RIM, y: from.y + uy * RIM };
  const p1 = { x: to.x - ux * RIM, y: to.y - uy * RIM };
  const sag = SAG_TAUT + (SAG_LOOSE - SAG_TAUT) * Math.min(1, Math.max(0, slack));
  const off = { x: -uy * SEPARATION, y: ux * SEPARATION + sag };
  const c1 = { x: p0.x + (p1.x - p0.x) / 3 + off.x, y: p0.y + (p1.y - p0.y) / 3 + off.y };
  const c2 = { x: p0.x + ((p1.x - p0.x) * 2) / 3 + off.x, y: p0.y + ((p1.y - p0.y) * 2) / 3 + off.y };
  const r = (n: number) => Math.round(n * 10) / 10;
  return {
    d: `M${r(p0.x)} ${r(p0.y)} C${r(c1.x)} ${r(c1.y)} ${r(c2.x)} ${r(c2.y)} ${r(p1.x)} ${r(p1.y)}`,
    tip: p1,
    pts: [p0, c1, c2, p1],
    mid: { x: (p0.x + 3 * c1.x + 3 * c2.x + p1.x) / 8, y: (p0.y + 3 * c1.y + 3 * c2.y + p1.y) / 8 },
  };
}

/** Seal centres on an ellipse, first at the top, clockwise. Fixed positions; the graph cannot be dragged. */
export function circleLayout(count: number, rx = 290, ry = 120): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, count);
    return { x: Math.round(rx * Math.cos(angle)), y: Math.round(ry * Math.sin(angle)) };
  });
}

export interface PlaybackFrame {
  /** Index of the closing cycle this frame plays. */
  cycle: number;
  /** Ropes the ink runs along, in walk order; `index` of `count` staggers the flow along the cycle. */
  ink: { invoice: string; index: number; count: number }[];
  /** Remaining amount of every rope once this cycle has closed. */
  remaining: Map<string, bigint>;
}

/**
 * One frame per closing cycle, in order. `before` is the outstanding amount of each invoice before the round
 * (the event's previous outstanding for the invoices it lists). The last frame equals before − x everywhere.
 */
export function planPlayback(cycles: readonly ClosingCycle[], before: ReadonlyMap<string, bigint>): PlaybackFrame[] {
  const remaining = new Map(before);
  return cycles.map((cycle, i) => {
    for (const step of cycle.steps) {
      const left = (remaining.get(step.invoice) ?? 0n) - step.amount;
      if (left < 0n) throw new RangeError(`cycle ${i} closes more of ${step.invoice} than is outstanding`);
      remaining.set(step.invoice, left);
    }
    return {
      cycle: i,
      ink: cycle.steps.map((s, index) => ({ invoice: s.invoice, index, count: cycle.steps.length })),
      remaining: new Map(remaining),
    };
  });
}

/** Total playback time: per cycle ink + thinning + gap; the last gap is not waited for. */
export function playbackMs(cycleCount: number): number {
  return cycleCount === 0 ? 0 : cycleCount * (INK_MS + THIN_MS + GAP_MS) - GAP_MS;
}

/** Point of a cubic bezier at t in [0, 1]. */
export function bezierAt(pts: Rope["pts"], t: number): Point {
  const u = 1 - t;
  const [a, b, c, d] = pts;
  return {
    x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
    y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
  };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Overlap area of two rectangles (0 when they do not touch); `pad` widens both by that margin. */
export function overlapArea(a: Rect, b: Rect, pad = 0): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + 2 * pad;
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + 2 * pad;
  return w > 0 && h > 0 ? w * h : 0;
}

/** Where the amount label of a rope can sit along it (centre first). */
const LABEL_STOPS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.28, 0.72, 0.22, 0.78] as const;
/** Room kept free around every label. */
const LABEL_GAP = 3;

export interface LabelRequest {
  id: string;
  rope: Rope;
  /** Size of the label box in px. */
  w: number;
  h: number;
  /** Bigger ropes choose first, so they keep the centre of their rope. */
  weight: number;
}

/** Label box of the seal and its name under it: ropes' labels keep clear of both. */
export function sealObstacles(centre: Point, nameWidth: number): Rect[] {
  return [
    { x: centre.x - SEAL_RADIUS, y: centre.y - SEAL_RADIUS, w: 2 * SEAL_RADIUS, h: 2 * SEAL_RADIUS },
    { x: centre.x - nameWidth / 2, y: centre.y + SEAL_RADIUS + 2, w: nameWidth, h: 34 },
  ];
}

/**
 * Positions the amount labels so no two overlap and none sits on a seal or a company name. Each label slides along its
 * own rope (never off it) to the first stop that is free; when none is, the stop with the least overlap wins.
 * Deterministic: the same ropes always give the same positions. Returns the label centre per rope id.
 */
export function placeLabels(requests: readonly LabelRequest[], obstacles: readonly Rect[]): Map<string, Point> {
  const order = [...requests].sort((a, b) => (a.weight === b.weight ? (a.id < b.id ? -1 : 1) : b.weight - a.weight));
  const placed: Rect[] = [];
  const out = new Map<string, Point>();
  for (const req of order) {
    let best: { at: Point; box: Rect; cost: number } | null = null;
    for (const t of LABEL_STOPS) {
      const at = bezierAt(req.rope.pts, t);
      const box = { x: at.x - req.w / 2, y: at.y - req.h / 2, w: req.w, h: req.h };
      const cost = [...placed, ...obstacles].reduce((n, r) => n + overlapArea(box, r, LABEL_GAP), 0);
      if (best === null || cost < best.cost) best = { at, box, cost };
      if (cost === 0) break;
    }
    if (best) {
      placed.push(best.box);
      out.set(req.id, best.at);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Rope graph, second generation (PLAN section E): a fixed 720 × 440 view, a fixed pentagon, two-way debts as separate
// arcs, collision-free labels and the focus/ink/delta timeline of the closing. New exports only; everything above is
// unchanged. Still pure: no DOM, no I/O.
// ---------------------------------------------------------------------------------------------------------------

/** E.1: the graph is drawn in this fixed view box, scaled by the browser. No measuring, no fitting. */
export const VIEW = { w: 720, h: 440 } as const;
/**
 * The part of the view box that is drawn: geometry lives in 720 × 440, but the seals and names only span x 53 to 667, so the
 * picture is cropped to x 40 to 680. The same box is shown a little larger, which keeps the amount pills legible.
 */
export const CROP = { x: 40, w: 640 } as const;
const CENTRE: Point = { x: 360, y: 218 };
const RX = 265;
const RY = 170;

/** E.1: seal centres, in member order. Five members sit on the pentagon (top, then clockwise); other counts on the same ellipse. */
export function pentagonLayout(count: number): Point[] {
  if (count === 5) {
    return [
      { x: 360, y: 56 },
      { x: 612, y: 168 },
      { x: 516, y: 356 },
      { x: 204, y: 356 },
      { x: 108, y: 168 },
    ];
  }
  return circleLayout(count, RX, RY).map((p) => ({ x: p.x + CENTRE.x, y: p.y + CENTRE.y }));
}

/** E.2: where a rope leaves the debtor's seal and arrives at the seller's (room for the dot). */
const RIM_FROM = 32;
const RIM_TO = 36;
/** Gravity: every rope hangs at least this much, and `slack` adds up to SAG_RANGE (px). */
const SAG_BASE = 4;
const SAG_RANGE = 28;

/**
 * A rope between two seal centres. `bow` px to the right of the direction of travel at the middle of the curve (so the
 * two ropes of a two-way debt separate by 2 × bow), plus gravity `4 + 28 × slack` px on both control points.
 */
export function ropeGeometryV2(from: Point, to: Point, slack: number, bow: number): Rope {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const p0 = { x: from.x + ux * RIM_FROM, y: from.y + uy * RIM_FROM };
  const p1 = { x: to.x - ux * RIM_TO, y: to.y - uy * RIM_TO };
  const sag = SAG_BASE + SAG_RANGE * Math.min(1, Math.max(0, slack));
  // A cubic whose control points are both offset by k reaches 3/4 k at its middle: ask for bow, offset by 4/3 bow.
  const k = (bow * 4) / 3;
  const off = { x: -uy * k, y: ux * k + sag };
  const c1 = { x: p0.x + (p1.x - p0.x) / 3 + off.x, y: p0.y + (p1.y - p0.y) / 3 + off.y };
  const c2 = { x: p0.x + ((p1.x - p0.x) * 2) / 3 + off.x, y: p0.y + ((p1.y - p0.y) * 2) / 3 + off.y };
  const r = (n: number) => Math.round(n * 10) / 10;
  return {
    d: `M${r(p0.x)} ${r(p0.y)} C${r(c1.x)} ${r(c1.y)} ${r(c2.x)} ${r(c2.y)} ${r(p1.x)} ${r(p1.y)}`,
    tip: p1,
    pts: [p0, c1, c2, p1],
    mid: { x: (p0.x + 3 * c1.x + 3 * c2.x + p1.x) / 8, y: (p0.y + 3 * c1.y + 3 * c2.y + p1.y) / 8 },
  };
}

/** Bow of a rope that is one of a pair (E.2), and the extra bow per further invoice between the same two companies. */
export const BOW_PAIR = 22;
const BOW_STEP = 14;

/**
 * E.2: `bow` per invoice. A company pair with ropes in both directions gives each rope 22 px; a single rope hangs by its
 * sag only (0); several invoices with the same debtor and seller get 22 + 14 × k for the k-th (in input order).
 */
export function ropeBows(invoices: readonly { id: string; debtor: string; seller: string }[]): Map<string, number> {
  const directions = new Map<string, Set<string>>();
  for (const inv of invoices) {
    const key = inv.debtor < inv.seller ? `${inv.debtor}|${inv.seller}` : `${inv.seller}|${inv.debtor}`;
    (directions.get(key) ?? directions.set(key, new Set()).get(key)!).add(`${inv.debtor}>${inv.seller}`);
  }
  const seen = new Map<string, number>();
  const out = new Map<string, number>();
  for (const inv of invoices) {
    const key = inv.debtor < inv.seller ? `${inv.debtor}|${inv.seller}` : `${inv.seller}|${inv.debtor}`;
    const directed = `${inv.debtor}>${inv.seller}`;
    const k = seen.get(directed) ?? 0;
    seen.set(directed, k + 1);
    const twoWay = (directions.get(key)?.size ?? 0) > 1;
    out.set(inv.id, k > 0 ? BOW_PAIR + BOW_STEP * k : twoWay ? BOW_PAIR : 0);
  }
  return out;
}

/**
 * E.5: the closing, per cycle: focus on it, ink runs, ropes thin, a gap. A rope's new amount is shown as the ink passes it.
 * Tightened after review (29 Nov 2026): 1180 ms per cycle (was 1190 + a 240 ms focus). Round 1 of the demo closes in two
 * cycles, so the whole settle (closing 2.48 s, then the figure counts and the stamps press, ~0.63 s) takes about 3.1 s.
 * The older INK_MS, THIN_MS and GAP_MS above stay for `playbackMs`.
 */
export const FOCUS_MS = 200;
export const CLOSE_INK_MS = 640;
export const CLOSE_THIN_MS = 260;
export const CLOSE_GAP_MS = 80;
export const DELTA_MS = 560;

/** Total time of the closing: every cycle focus + ink + thin + gap (the last gap is not waited for), then the focus is released. */
export function closingMs(cycles: number): number {
  return cycles === 0 ? 0 : cycles * (FOCUS_MS + CLOSE_INK_MS + CLOSE_THIN_MS + CLOSE_GAP_MS) - CLOSE_GAP_MS + FOCUS_MS;
}

/** E.3: amount label box for a printed amount: Plex Sans tabular 12 px, at most 7.25 px per character plus 14 px padding, 20 px high. */
export function labelSize(text: string): { w: number; h: number } {
  return { w: Math.round((text.length * 7.25 + 14) * 10) / 10, h: 20 };
}

/** E.1: a company name in at most two lines of at most `max` characters (Plex Sans 500 12 px); a third line is cut with "…". */
export function nameLines(name: string, max = 16): string[] {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line && (line + " " + word).length > max) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length <= 2) return lines;
  const kept = lines.slice(0, 2);
  kept[1] = `${kept[1]!.slice(0, Math.max(1, max - 1))}…`;
  return kept;
}

const NAME_LINE_H = 14;
const NAME_CHAR_W = 6.6;

/**
 * Where a seal's name sits (E.1): two lines below the seal, or, for a seal near the top edge (y < 100), one line above it
 * so the name never lies on the ropes that leave downwards. `top` is the top of the text block, `lines` the lines.
 */
export function sealName(centre: Point, name: string): { lines: string[]; top: number; above: boolean } {
  const above = centre.y < 100;
  if (above) return { lines: [name], top: centre.y - SEAL_RADIUS - 8 - NAME_LINE_H + 3, above };
  const lines = nameLines(name);
  return { lines, top: centre.y + SEAL_RADIUS + 6, above };
}

/** Obstacle boxes of one seal: its ring and its name block. Labels keep clear of both. */
export function sealBoxes(centre: Point, name: string): Rect[] {
  const { lines, top } = sealName(centre, name);
  const w = Math.min(190, Math.max(...lines.map((l) => l.length), 1) * NAME_CHAR_W + 8);
  return [
    { x: centre.x - SEAL_RADIUS, y: centre.y - SEAL_RADIUS, w: 2 * SEAL_RADIUS, h: 2 * SEAL_RADIUS },
    { x: centre.x - w / 2, y: top, w, h: lines.length * NAME_LINE_H },
  ];
}

const LABEL_STOPS_V2 = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74] as const;
const LABEL_OFFSETS = [14, -14, 28, -28] as const;

/**
 * E.3: like `placeLabels`, plus a sideways search. Each label first slides along its rope over LABEL_STOPS_V2; if the best
 * stop still overlaps something, the stops are tried again at ±14 and ±28 px off the rope (away from the graph centre
 * first); the least-cost position wins, ties go to the earlier candidate, bigger ropes choose first, then by id. Centres are
 * kept inside the view. Deterministic.
 */
export function placeLabelsV2(requests: readonly LabelRequest[], obstacles: readonly Rect[]): Map<string, Point> {
  const order = [...requests].sort((a, b) => (a.weight === b.weight ? (a.id < b.id ? -1 : 1) : b.weight - a.weight));
  const placed: Rect[] = [];
  const out = new Map<string, Point>();
  const clamp = (p: Point, w: number): Point => ({
    x: Math.min(VIEW.w - w / 2 - 4, Math.max(w / 2 + 4, p.x)),
    y: Math.min(VIEW.h - 14, Math.max(14, p.y)),
  });
  for (const req of order) {
    const cost = (at: Point) => {
      const box = { x: at.x - req.w / 2, y: at.y - req.h / 2, w: req.w, h: req.h };
      return { box, cost: [...placed, ...obstacles].reduce((n, r) => n + overlapArea(box, r, LABEL_GAP), 0) };
    };
    let best: { at: Point; box: Rect; cost: number; stop: number } | null = null;
    for (const t of LABEL_STOPS_V2) {
      const at = clamp(bezierAt(req.rope.pts, t), req.w);
      const c = cost(at);
      if (best === null || c.cost < best.cost) best = { at, ...c, stop: t };
      if (c.cost === 0) break;
    }
    if (best && best.cost > 0) {
      // Sideways: the normal of the rope at the best stop, signed to point away from the graph centre.
      const e = 0.01;
      const a = bezierAt(req.rope.pts, Math.max(0, best.stop - e));
      const b = bezierAt(req.rope.pts, Math.min(1, best.stop + e));
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      let n = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
      const base = bezierAt(req.rope.pts, best.stop);
      if (n.x * (base.x - CENTRE.x) + n.y * (base.y - CENTRE.y) < 0) n = { x: -n.x, y: -n.y };
      let side = best;
      for (const off of LABEL_OFFSETS) {
        for (const t of LABEL_STOPS_V2) {
          const p = bezierAt(req.rope.pts, t);
          const at = clamp({ x: p.x + n.x * off, y: p.y + n.y * off }, req.w);
          const c = cost(at);
          if (c.cost < side.cost) side = { at, ...c, stop: t };
          if (c.cost === 0) break;
        }
        if (side.cost === 0) break;
      }
      best = side;
    }
    if (best) {
      placed.push(best.box);
      out.set(req.id, best.at);
    }
  }
  return out;
}
