// Rope graph, second generation (PLAN section E): fixed pentagon, two-way arcs, collision-free labels, closing timeline.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  BOW_PAIR,
  CROP,
  CLOSE_GAP_MS,
  CLOSE_INK_MS,
  CLOSE_THIN_MS,
  DELTA_MS,
  FOCUS_MS,
  GAP_MS,
  INK_MS,
  THIN_MS,
  VIEW,
  closingMs,
  labelSize,
  nameLines,
  overlapArea,
  pentagonLayout,
  placeLabelsV2,
  playbackMs,
  ropeBows,
  ropeGeometryV2,
  ropeSlack,
  sealBoxes,
  type LabelRequest,
  type Rect,
} from "../lib/sandbox/rope.ts";

const EUR = 1_000_000n;
const demo = JSON.parse(readFileSync(new URL("../../reference-models/demo_expected.json", import.meta.url), "utf8")) as {
  members: string[];
  invoices: { id: number; debtor: string; creditor: string; amount_eur: number }[];
  round1: { x_eur: number[] };
  round2: { x_eur: number[] };
};
// The demo companies as the app shows them (names come from the chain; these are the demo files' names).
const NAMES: Record<string, string> = {
  M: "Kantelberg Machinebouw NV",
  S1: "Ravelstein Staal BV",
  S2: "Oudemolen Kunststoffen NV",
  L: "Lambermont Logistique SA",
  D: "Zonnebeke Distributie BV",
};

test("the drawn crop contains every seal and name of the pentagon", () => {
  const names = ["Kantelberg Machinebouw NV", "Ravelstein Staal BV", "Oudemolen Kunststoffen NV", "Lambermont Logistique SA", "Zonnebeke Distributie BV"];
  pentagonLayout(5).forEach((c, i) => {
    for (const box of sealBoxes(c, names[i]!)) {
      assert.ok(box.x >= CROP.x && box.x + box.w <= CROP.x + CROP.w && box.y >= 0 && box.y + box.h <= VIEW.h, `box of seal ${i} is inside the crop`);
    }
  });
});

const formatEur = (n: number) => `€${n.toLocaleString("en-IE")}`;

/** The demo's ropes as RopeGraph lays them out at a point of the story: 0 = start, 1 = after round 1, 2 = after round 2. */
function demoGraph(rounds: number) {
  const centres = new Map(pentagonLayout(demo.members.length).map((c, i) => [demo.members[i]!, c]));
  const left = demo.invoices.map((inv, i) => inv.amount_eur - (rounds >= 1 ? demo.round1.x_eur[i]! : 0) - (rounds >= 2 ? demo.round2.x_eur[i]! : 0));
  const largest = BigInt(Math.max(...demo.invoices.map((inv) => inv.amount_eur))) * EUR;
  const bows = ropeBows(demo.invoices.map((inv) => ({ id: String(inv.id), debtor: inv.debtor, seller: inv.creditor })));
  const requests: LabelRequest[] = [];
  demo.invoices.forEach((inv, i) => {
    if (left[i]! <= 0) return;
    const remaining = BigInt(left[i]!) * EUR;
    const rope = ropeGeometryV2(centres.get(inv.debtor)!, centres.get(inv.creditor)!, ropeSlack(remaining, largest), bows.get(String(inv.id))!);
    const { w, h } = labelSize(formatEur(left[i]!));
    requests.push({ id: String(inv.id), rope, w, h, weight: left[i]! });
  });
  const obstacles = demo.members.flatMap((m) => sealBoxes(centres.get(m)!, NAMES[m]!));
  return { centres, requests, obstacles, placed: placeLabelsV2(requests, obstacles) };
}

test("pentagon: five seals at the fixed positions, inside the view; other counts stay on the ellipse", () => {
  assert.deepEqual(pentagonLayout(5), [
    { x: 360, y: 56 },
    { x: 612, y: 168 },
    { x: 516, y: 356 },
    { x: 204, y: 356 },
    { x: 108, y: 168 },
  ]);
  for (const count of [1, 2, 3, 4, 6, 7]) {
    const p = pentagonLayout(count);
    assert.equal(p.length, count);
    for (const c of p) assert.ok(c.x >= 28 && c.x <= VIEW.w - 28 && c.y >= 28 && c.y <= VIEW.h - 28);
  }
});

test("a two-way debt bows apart by 2 × 22 px; a single rope has no bow; further invoices of one direction bow more", () => {
  const bows = ropeBows([
    { id: "a", debtor: "M", seller: "S2" },
    { id: "b", debtor: "S2", seller: "M" },
    { id: "c", debtor: "M", seller: "S1" },
    { id: "d", debtor: "L", seller: "D" },
    { id: "e", debtor: "L", seller: "D" },
  ]);
  assert.equal(bows.get("a"), BOW_PAIR);
  assert.equal(bows.get("b"), BOW_PAIR);
  assert.equal(bows.get("c"), 0);
  assert.equal(bows.get("d"), 0);
  assert.equal(bows.get("e"), BOW_PAIR + 14);
  const m = { x: 360, y: 56 };
  const s = { x: 516, y: 356 };
  const ab = ropeGeometryV2(m, s, 0.5, BOW_PAIR);
  const ba = ropeGeometryV2(s, m, 0.5, BOW_PAIR);
  assert.ok(Math.hypot(ab.mid.x - ba.mid.x, ab.mid.y - ba.mid.y) > 2 * BOW_PAIR * 0.9, "the two ropes are apart by about 44 px at the middle");
  const taut = ropeGeometryV2({ x: 0, y: 0 }, { x: 300, y: 0 }, 0, 0);
  const loose = ropeGeometryV2({ x: 0, y: 0 }, { x: 300, y: 0 }, 1, 0);
  assert.ok(loose.mid.y > taut.mid.y && taut.mid.y > 0, "every rope hangs, a loose one lower");
});

test("names: two lines of at most 16 characters, a third line is cut", () => {
  assert.deepEqual(nameLines("Kantelberg Machinebouw NV"), ["Kantelberg", "Machinebouw NV"]);
  assert.deepEqual(nameLines("Ravelstein Staal BV"), ["Ravelstein Staal", "BV"]);
  assert.equal(nameLines("One Two Three Four Five Six Seven Eight").length, 2);
  assert.ok(nameLines("One Two Three Four Five Six Seven Eight")[1]!.endsWith("…"));
});

// 1440 × 900 and 1280 × 800: the graph is drawn in a fixed 720 × 440 view box and scaled by the browser (about 0.91 and 0.78
// there, from the hero and the round screen), so label geometry is the same at both widths; the check also makes sure the
// scaled label text stays legible (12 px × scale ≥ 9 px).
for (const [width, graphPx] of [[1440, 656], [1280, 560]] as const) {
  test(`amount labels overlap neither each other nor a seal or name, at every stage of the demo (${width} px wide)`, () => {
    assert.ok((12 * graphPx) / VIEW.w >= 9, "label text stays legible at this width");
    for (const rounds of [0, 1, 2]) {
      const { requests, obstacles, placed } = demoGraph(rounds);
      assert.equal(placed.size, requests.length);
      const boxes = requests.map((r) => {
        const at = placed.get(r.id)!;
        assert.ok(at.x - r.w / 2 >= 0 && at.x + r.w / 2 <= VIEW.w && at.y - r.h / 2 >= 0 && at.y + r.h / 2 <= VIEW.h, `label ${r.id} stays in the view`);
        return { id: r.id, box: { x: at.x - r.w / 2, y: at.y - r.h / 2, w: r.w, h: r.h } as Rect };
      });
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) assert.equal(overlapArea(a.box, b.box), 0, `labels ${a.id} and ${b.id} overlap (after ${rounds} rounds)`);
        for (const o of obstacles) assert.equal(overlapArea(a.box, o), 0, `label ${a.id} sits on a seal or name (after ${rounds} rounds)`);
      }
    }
  });
}

test("label placement is deterministic", () => {
  const a = demoGraph(0);
  const b = demoGraph(0);
  assert.deepEqual([...a.placed], [...b.placed]);
});

test("closing timeline: focus + ink + thin + gap per cycle, then the focus is released (round 1 of the demo is 2 cycles)", () => {
  assert.deepEqual([FOCUS_MS, CLOSE_INK_MS, CLOSE_THIN_MS, CLOSE_GAP_MS, DELTA_MS], [200, 640, 260, 80, 560]);
  assert.equal(closingMs(0), 0);
  assert.equal(closingMs(1), FOCUS_MS + CLOSE_INK_MS + CLOSE_THIN_MS + FOCUS_MS);
  assert.equal(closingMs(2), 2 * 1180 - 80 + 200);
  // With the figure count (600 ms) and the stamps after it, the demo's settle stays within 3.0-3.5 s.
  assert.ok(closingMs(2) + 600 >= 3000 && closingMs(2) + 650 <= 3500);
  assert.equal(playbackMs(4), 4 * 950 - 150, "the old playback time is unchanged");
});
