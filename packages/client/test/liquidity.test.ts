// Liquidity slider vectors (docs/SPEC.md "Sürgü için test vektörleri") through the client function the UI calls,
// and the default budgets of round 2.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SolverInvoice } from "@unknot/solver";
import { InvoiceStatus, type Invoice } from "../src/generated/index.ts";
import { budgetAtPercent, defaultBudgets, floorToCent, simulateLiquidity, SLIDER_MAX_PERCENT } from "../src/liquidity.ts";
import type { Keyed } from "../src/round-input.ts";

interface Demo {
  members: string[];
  invoices: { id: number; debtor: string; creditor: string; amount_eur: number; days_overdue: number }[];
  round1: { x_eur: number[] };
  round2: { budgets_eur: Record<string, number> };
  slider_single_round_from_scratch: { budget_pct: number; closed_eur: number; cash_eur: number }[];
}
const demo = JSON.parse(readFileSync(new URL("../../../reference-models/demo_expected.json", import.meta.url), "utf8")) as Demo;
const EUR = 1_000_000n;
// Valid base58 strings of 44 characters (the solver orders by decoded bytes).
const fake = (tag: string, i: number) => `${tag}${"ABCDEFGHJK"[i]}`.padEnd(44, "Z");
const member = Object.fromEntries(demo.members.map((m, i) => [m, fake("Mem", i)]));

function solverInvoices(outstandingEur: number[]): SolverInvoice[] {
  return demo.invoices.map((inv, i) => ({
    address: fake("Vnv", i),
    debtor: member[inv.debtor]!,
    seller: member[inv.creditor]!,
    outstanding: BigInt(outstandingEur[i]!) * EUR,
    daysOverdue: inv.days_overdue,
  }));
}

test("slider values equal slider_single_round_from_scratch of demo_expected.json at every vector", () => {
  const invoices = solverInvoices(demo.invoices.map((i) => i.amount_eur));
  const members = Object.values(member);
  assert.equal(demo.slider_single_round_from_scratch.length, 6);
  for (const v of demo.slider_single_round_from_scratch) {
    const p = simulateLiquidity(members, invoices, v.budget_pct);
    assert.equal(p.closed, BigInt(v.closed_eur) * EUR, `debt closed at ${v.budget_pct}%`);
    assert.equal(p.cashUsed, BigInt(v.cash_eur) * EUR, `cash used at ${v.budget_pct}%`);
  }
});

test("every whole percent 0–50 is solvable and closes more as cash grows", () => {
  const invoices = solverInvoices(demo.invoices.map((i) => i.amount_eur));
  const members = Object.values(member);
  let prev = -1n;
  for (let pct = 0; pct <= SLIDER_MAX_PERCENT; pct++) {
    const p = simulateLiquidity(members, invoices, pct);
    assert.ok(p.closed >= prev, `closed does not shrink at ${pct}%`);
    assert.ok(p.cashUsed <= Object.values(p.budgets).reduce((s, b) => s + b, 0n));
    prev = p.closed;
  }
});

test("budgets are whole cents", () => {
  assert.equal(floorToCent(12_345_678n), 12_340_000n);
  assert.equal(budgetAtPercent(1_000_333_333n, 10), 100_030_000n);
  assert.equal(budgetAtPercent(85_000n * EUR, 10), 8_500n * EUR);
  assert.throws(() => budgetAtPercent(1n, 0.5), RangeError);
});

test("default budgets after round 1 are 10% of the remaining debt: round 2 of demo_expected.json", () => {
  const remaining = demo.invoices.map((inv, i) => inv.amount_eur - demo.round1.x_eur[i]!);
  const invoices: Keyed<Invoice>[] = demo.invoices.map((inv, i) => ({
    address: `invoice-${i}` as never,
    data: {
      debtor: member[inv.debtor]!,
      seller: member[inv.creditor]!,
      amount: BigInt(inv.amount_eur) * EUR,
      outstanding: BigInt(remaining[i]!) * EUR,
      status: InvoiceStatus.Accepted,
    } as unknown as Invoice,
  }));
  // A vetoed invoice and a fully settled one do not count as debt.
  invoices.push({ address: "vetoed" as never, data: { debtor: member.M!, outstanding: 99n * EUR, status: InvoiceStatus.Vetoed } as unknown as Invoice });
  const budgets = defaultBudgets(Object.values(member), invoices);
  for (const m of demo.members) assert.equal(budgets.get(member[m]!), BigInt(demo.round2.budgets_eur[m]!) * EUR, `budget of ${m}`);
});
