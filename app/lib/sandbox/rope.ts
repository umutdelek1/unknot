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
