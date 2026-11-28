// Cycle decomposition (plan S17) on the two demo rounds of reference-models/demo_expected.json.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compareAddresses, solve, type SolverInvoice } from "@unknot/solver";
import { decomposeCycles, type ClosingCycle, type CycleFill } from "../src/cycles.ts";

interface Demo {
  members: string[];
  invoices: { id: number; debtor: string; creditor: string; amount_eur: number; days_overdue: number }[];
  round1: { x_eur: number[]; budgets_eur: Record<string, number> };
  round2: { x_eur: number[]; budgets_eur: Record<string, number>; cash_used_eur: number };
}
const demo = JSON.parse(readFileSync(new URL("../../../reference-models/demo_expected.json", import.meta.url), "utf8")) as Demo;
const EUR = 1_000_000n;

// Fixed addresses (any base58 string of 32 bytes' worth works for ordering); the order differs from the list order.
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function fake(seed: number): string {
  let s = seed;
  const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);
  return Array.from({ length: 44 }, () => ALPHABET[next() % 58]).join("");
}
const member = Object.fromEntries(demo.members.map((m, i) => [m, fake(100 + i)]));
const invoiceAddr = demo.invoices.map((_, i) => fake(200 + i));

function fills(x: number[]): CycleFill[] {
  return demo.invoices.flatMap((inv, i) =>
    x[i]! > 0
      ? [{ invoice: invoiceAddr[i]!, debtor: member[inv.debtor]!, seller: member[inv.creditor]!, x: BigInt(x[i]!) * EUR }]
      : [],
  );
}

function checks(label: string, input: CycleFill[], cycles: ClosingCycle[]) {
  const byInvoice = new Map(input.map((f) => [f.invoice, f]));
  // Every invoice's x is closed exactly once over all cycles.
  const closed = new Map<string, bigint>();
  for (const c of cycles) {
    assert.ok(c.amount > 0n && c.steps.length > 0, `${label}: non-empty cycle`);
    for (const s of c.steps) {
      assert.equal(s.amount, c.amount);
      closed.set(s.invoice, (closed.get(s.invoice) ?? 0n) + s.amount);
    }
    // Without the vault the steps form a closed walk debtor → seller → …; with it the walk has exactly one gap.
    const hops = c.steps.map((s) => byInvoice.get(s.invoice)!);
    const gaps = hops.filter((h, i) => h.seller !== hops[(i + 1) % hops.length]!.debtor).length;
    assert.equal(gaps, c.viaVault ? 1 : 0, `${label}: cycle is closed${c.viaVault ? " through the vault" : ""}`);
  }
  for (const f of input) assert.equal(closed.get(f.invoice), f.x, `${label}: x of ${f.invoice}`);
  assert.equal(closed.size, input.length);
}

test("round 1 (no cash): closing cycles never touch the vault", () => {
  const input = fills(demo.round1.x_eur);
  const cycles = decomposeCycles(input);
  checks("round 1", input, cycles);
  assert.ok(cycles.length >= 1);
  assert.ok(cycles.every((c) => !c.viaVault));
  assert.equal(cycles.reduce((s, c) => s + c.amount * BigInt(c.steps.length), 0n), 33_000n * EUR);
});

test("round 2 (with budgets): cycles through the vault add up to the cash used", () => {
  const input = fills(demo.round2.x_eur);
  const cycles = decomposeCycles(input);
  checks("round 2", input, cycles);
  assert.ok(cycles.some((c) => c.viaVault));
  const cash = cycles.filter((c) => c.viaVault).reduce((s, c) => s + c.amount, 0n);
  assert.equal(cash, BigInt(demo.round2.cash_used_eur) * EUR);
});

test("deterministic: the same fills in any order give the same cycles", () => {
  for (const x of [demo.round1.x_eur, demo.round2.x_eur]) {
    const input = fills(x);
    const expected = JSON.stringify(decomposeCycles(input), (_, v) => (typeof v === "bigint" ? v.toString() : v));
    for (const perm of [[...input].reverse(), [...input].sort((a, b) => compareAddresses(b.invoice, a.invoice)), [...input.slice(2), ...input.slice(0, 2)]]) {
      assert.equal(JSON.stringify(decomposeCycles(perm), (_, v) => (typeof v === "bigint" ? v.toString() : v)), expected);
    }
  }
});

test("solver output of both demo rounds decomposes (round 2 starts from the post-round-1 outstanding)", () => {
  const members = Object.values(member);
  const budgets = (eur: Record<string, number>) => Object.fromEntries(demo.members.map((m) => [member[m]!, BigInt(eur[m]!) * EUR]));
  const outstanding = demo.invoices.map((inv, i) => BigInt(inv.amount_eur - demo.round1.x_eur[i]!) * EUR);
  const invoices: SolverInvoice[] = demo.invoices.map((inv, i) => ({
    address: invoiceAddr[i]!,
    debtor: member[inv.debtor]!,
    seller: member[inv.creditor]!,
    outstanding: outstanding[i]!,
    daysOverdue: inv.days_overdue,
  }));
  const r = solve({ members, invoices, budgets: budgets(demo.round2.budgets_eur), maxInvoices: 6, limitMode: "oldest-first" });
  const input: CycleFill[] = r.fills.map((f) => {
    const inv = invoices.find((i) => i.address === f.invoice)!;
    return { invoice: f.invoice, debtor: inv.debtor, seller: inv.seller, x: f.x };
  });
  checks("solver round 2", input, decomposeCycles(input));
});

test("a plain triangle is one cycle in address order; unbalanced nets are refused", () => {
  const [a, b, c] = ["A", "B", "C"].map((_, i) => fake(900 + i)).sort(compareAddresses) as [string, string, string];
  const tri: CycleFill[] = [
    { invoice: fake(1), debtor: a, seller: b, x: 5n * EUR },
    { invoice: fake(2), debtor: b, seller: c, x: 5n * EUR },
    { invoice: fake(3), debtor: c, seller: a, x: 5n * EUR },
  ];
  const cycles = decomposeCycles(tri);
  assert.equal(cycles.length, 1);
  assert.deepEqual(cycles[0]!.steps.map((s) => s.invoice), [tri[0]!.invoice, tri[1]!.invoice, tri[2]!.invoice]);
  assert.equal(cycles[0]!.viaVault, false);
  assert.deepEqual(decomposeCycles([]), []);
  assert.throws(() => decomposeCycles([{ ...tri[0]!, x: 0n }]), RangeError);
  assert.throws(() => decomposeCycles([tri[0]!, tri[0]!]), RangeError);
});
