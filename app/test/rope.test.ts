// Rope graph maths (DESIGN §7.8) and the playback plan of the closing animation.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decomposeCycles, type CycleFill } from "@unknot/client";
import { circleLayout, overlapArea, placeLabels, planPlayback, playbackMs, ratio, ropeGeometry, ropeSlack, ropeWidth, sealObstacles, GAP_MS, INK_MS, THIN_MS, type LabelRequest } from "../lib/sandbox/rope.ts";

const EUR = 1_000_000n;

test("width = 2 + 8 × remaining / largest remaining", () => {
  assert.equal(ropeWidth(62_000n * EUR, 62_000n * EUR), 10);
  assert.equal(ropeWidth(31_000n * EUR, 62_000n * EUR), 6);
  assert.equal(ropeWidth(0n, 62_000n * EUR), 2);
  assert.equal(ropeWidth(5n, 0n), 2);
  assert.equal(ratio(70_000n * EUR, 62_000n * EUR), 1); // never above 1
});

test("slack is inversely proportional to the remaining amount: taut with much debt, loose with little", () => {
  const largest = 62_000n * EUR;
  assert.equal(ropeSlack(largest, largest), 0);
  assert.equal(ropeSlack(0n, largest), 1);
  assert.ok(ropeSlack(10_000n * EUR, largest) > ropeSlack(40_000n * EUR, largest));
  const taut = ropeGeometry({ x: 0, y: 0 }, { x: 300, y: 0 }, 0);
  const loose = ropeGeometry({ x: 0, y: 0 }, { x: 300, y: 0 }, 1);
  assert.ok(loose.mid.y > taut.mid.y, "a loose rope hangs lower");
  assert.ok(taut.d.startsWith("M") && taut.d.includes("C"));
});

test("two opposite ropes between the same seals do not coincide", () => {
  const a = { x: -100, y: 0 };
  const b = { x: 100, y: 0 };
  const ab = ropeGeometry(a, b, 0.5);
  const ba = ropeGeometry(b, a, 0.5);
  assert.ok(Math.abs(ab.mid.y - ba.mid.y) > 20);
});

test("seals sit on an ellipse, first at the top", () => {
  const p = circleLayout(5);
  assert.equal(p.length, 5);
  assert.deepEqual(p[0], { x: 0, y: -120 });
  assert.equal(new Set(p.map((q) => `${q.x},${q.y}`)).size, 5);
});

test("playback: one frame per closing cycle, ending on before − x; timings are DESIGN §7.8", () => {
  const demo = JSON.parse(readFileSync(new URL("../../reference-models/demo_expected.json", import.meta.url), "utf8")) as {
    invoices: { id: number; debtor: string; creditor: string; amount_eur: number }[];
    round1: { x_eur: number[] };
  };
  const fills: CycleFill[] = demo.invoices.flatMap((inv, i) =>
    demo.round1.x_eur[i]! > 0 ? [{ invoice: `inv${i}`, debtor: inv.debtor, seller: inv.creditor, x: BigInt(demo.round1.x_eur[i]!) * EUR }] : [],
  );
  const cycles = decomposeCycles(fills);
  const before = new Map(demo.invoices.map((inv, i) => [`inv${i}`, BigInt(inv.amount_eur) * EUR]));
  const frames = planPlayback(cycles, before);
  assert.equal(frames.length, cycles.length);
  const last = frames[frames.length - 1]!.remaining;
  for (const [i, inv] of demo.invoices.entries()) assert.equal(last.get(`inv${i}`), BigInt(inv.amount_eur - demo.round1.x_eur[i]!) * EUR);
  // remaining only ever goes down
  for (let k = 1; k < frames.length; k++) for (const [id, v] of frames[k]!.remaining) assert.ok(v <= frames[k - 1]!.remaining.get(id)!);
  // ink indices run 0..count-1 along each cycle
  for (const f of frames) assert.deepEqual(f.ink.map((s) => s.index), f.ink.map((_, i) => i));
  assert.equal(playbackMs(0), 0);
  assert.equal(playbackMs(3), 3 * (INK_MS + THIN_MS + GAP_MS) - GAP_MS);
  assert.deepEqual([INK_MS, THIN_MS, GAP_MS], [500, 300, 150]);
  // a cycle that closes more than is outstanding is a bug, not a drawing
  assert.throws(() => planPlayback(cycles, new Map(before).set("inv0", 1n)), RangeError);
});

// ---- amount labels never collide (DESIGN §7.8) ----

const demo = JSON.parse(readFileSync(new URL("../../reference-models/demo_expected.json", import.meta.url), "utf8")) as {
  members: string[];
  invoices: { debtor: string; creditor: string; amount_eur: number }[];
  round1: { x_eur: number[] };
  round2: { x_eur: number[] };
};

/** The demo's ropes at a given point of the story (0 = start, 1 = after round 1, 2 = after round 2), seals rotated by `shift`. */
function demoLabels(rounds: number, shift: number) {
  const members = demo.members.map((_, i) => demo.members[(i + shift) % demo.members.length]!);
  const centres = new Map(circleLayout(members.length).map((c, i) => [members[i]!, c]));
  const left = demo.invoices.map((inv, i) => inv.amount_eur - (rounds >= 1 ? demo.round1.x_eur[i]! : 0) - (rounds >= 2 ? demo.round2.x_eur[i]! : 0));
  const largest = BigInt(Math.max(...demo.invoices.map((inv) => inv.amount_eur))) * EUR;
  const requests: LabelRequest[] = [];
  demo.invoices.forEach((inv, i) => {
    if (left[i]! <= 0) return;
    const remaining = BigInt(left[i]!) * EUR;
    const rope = ropeGeometry(centres.get(inv.debtor)!, centres.get(inv.creditor)!, ropeSlack(remaining, largest));
    requests.push({ id: String(i), rope, w: `€${left[i]!.toLocaleString("en-IE")}`.length * 7.4 + 10, h: 18, weight: left[i]! });
  });
  const obstacles = [...centres.values()].flatMap((c) => sealObstacles(c, 120));
  return { requests, obstacles, placed: placeLabels(requests, obstacles) };
}

test("amount labels overlap neither each other nor a seal or company name, at every stage and rotation of the demo", () => {
  for (const rounds of [0, 1, 2]) {
    for (let shift = 0; shift < demo.members.length; shift++) {
      const { requests, obstacles, placed } = demoLabels(rounds, shift);
      assert.equal(placed.size, requests.length);
      const boxes = requests.map((r) => {
        const at = placed.get(r.id)!;
        return { id: r.id, box: { x: at.x - r.w / 2, y: at.y - r.h / 2, w: r.w, h: r.h } };
      });
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) assert.equal(overlapArea(a.box, b.box), 0, `labels ${a.id} and ${b.id} overlap (after ${rounds} rounds, shift ${shift})`);
        for (const o of obstacles) assert.equal(overlapArea(a.box, o), 0, `label ${a.id} sits on a seal or name (after ${rounds} rounds, shift ${shift})`);
      }
    }
  }
});

test("label placement is deterministic and keeps a label on its own rope", () => {
  const a = demoLabels(0, 0);
  const b = demoLabels(0, 0);
  assert.deepEqual([...a.placed], [...b.placed]);
  for (const r of a.requests) {
    const at = a.placed.get(r.id)!;
    const near = Array.from({ length: 101 }, (_, k) => k / 100).some((t) => {
      const [p0, c1, c2, p1] = r.rope.pts;
      const u = 1 - t;
      const x = u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x;
      const y = u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y;
      return Math.hypot(x - at.x, y - at.y) < 1;
    });
    assert.ok(near, `label ${r.id} is on its rope`);
  }
});
