// Liquidity slider vectors (docs/SPEC.md "Sürgü için test vektörleri"):
// one round from scratch, budget = pct% of each member's total debt. Simulation only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { solve, type SolverInvoice } from "../src/index.ts";
import { EUR, fakeAddress, loadDemo, rng } from "./helpers.ts";

const demo = loadDemo();

test("slider vectors match reference", () => {
  const r = rng(7);
  const member: Record<string, string> = {};
  for (const m of demo.members) member[m] = fakeAddress(r);
  const invoices: SolverInvoice[] = demo.invoices.map((inv) => ({
    address: fakeAddress(r),
    debtor: member[inv.debtor]!,
    seller: member[inv.creditor]!,
    outstanding: BigInt(inv.amount_eur) * EUR,
    daysOverdue: inv.days_overdue,
  }));
  const debt: Record<string, bigint> = {};
  for (const inv of invoices) debt[inv.debtor] = (debt[inv.debtor] ?? 0n) + inv.outstanding;

  for (const v of demo.slider_single_round_from_scratch) {
    const budgets: Record<string, bigint> = {};
    for (const [m, d] of Object.entries(debt)) budgets[m] = (d * BigInt(v.budget_pct)) / 100n;
    // The slider is a simulation over all invoices; the 6-invoice transaction limit does not apply.
    const res = solve({ members: Object.values(member), invoices, budgets, maxInvoices: Infinity });
    assert.equal(res.closed, BigInt(v.closed_eur) * EUR, `closed at ${v.budget_pct}%`);
    assert.equal(res.cashUsed, BigInt(v.cash_eur) * EUR, `cash at ${v.budget_pct}%`);
  }
});
