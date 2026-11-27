// Demo rounds from reference-models/demo_expected.json (docs/SPEC.md "Sonuçlar").
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareAddresses, solve, toSettleArgs, type SolverInvoice } from "../src/index.ts";
import { EUR, fakeAddress, hasNegativeResidualCycle, loadDemo, rng } from "./helpers.ts";

const demo = loadDemo();

/** Builds the demo cluster with random addresses, so on-chain order differs from list order. */
function cluster(seed: number) {
  const r = rng(seed);
  const member: Record<string, string> = {};
  for (const m of demo.members) member[m] = fakeAddress(r);
  const invAddr = demo.invoices.map(() => fakeAddress(r));
  const mr: Record<string, string> = {};
  for (const m of demo.members) mr[member[m]!] = fakeAddress(r);
  return { member, invAddr, mr };
}

function invoicesWith(c: ReturnType<typeof cluster>, outstandingEur: number[]): SolverInvoice[] {
  return demo.invoices.map((inv, i) => ({
    address: c.invAddr[i]!,
    debtor: c.member[inv.debtor]!,
    seller: c.member[inv.creditor]!,
    outstanding: BigInt(outstandingEur[i]!) * EUR,
    daysOverdue: inv.days_overdue,
  }));
}

function budgetsOf(c: ReturnType<typeof cluster>, eur: Record<string, number>) {
  const b: Record<string, bigint> = {};
  for (const [k, v] of Object.entries(eur)) b[c.member[k]!] = BigInt(v) * EUR;
  return b;
}

/** x per demo invoice id (list order), in EUR. */
function xById(c: ReturnType<typeof cluster>, fills: { invoice: string; x: bigint }[]): number[] {
  const byAddr = new Map(fills.map((f) => [f.invoice, f.x]));
  return c.invAddr.map((a) => Number((byAddr.get(a) ?? 0n) / EUR));
}

for (const seed of [1, 2, 3, 42, 2026]) {
  test(`demo round 1 and round 2 match reference (address seed ${seed})`, () => {
    const c = cluster(seed);
    const members = Object.values(c.member);

    // Round 1: no cash.
    const out1 = demo.invoices.map((i) => i.amount_eur);
    const inv1 = invoicesWith(c, out1);
    const b1 = budgetsOf(c, demo.round1.budgets_eur);
    const r1 = solve({ members, invoices: inv1, budgets: b1 });
    assert.deepEqual(xById(c, r1.fills), demo.round1.x_eur);
    assert.equal(r1.closed, BigInt(demo.round1.closed_eur) * EUR);
    assert.equal(r1.cashUsed, BigInt(demo.round1.cash_used_eur) * EUR);
    assert.equal(r1.fills.length, demo.round1.invoices_touched);
    for (const m of demo.members) {
      const claim = (b1[c.member[m]!] ?? 0n) + r1.nets[c.member[m]!]!;
      assert.equal(claim, BigInt(demo.round1.claims_eur[m]!) * EUR, `round 1 claim of ${m}`);
    }
    assert.equal(hasNegativeResidualCycle(members, inv1, b1, r1), false);

    // Round 2: outstanding after round 1, budgets = 10% of each member's remaining debt.
    const out2 = out1.map((a, i) => a - demo.round1.x_eur[i]!);
    const debt: Record<string, number> = {};
    demo.invoices.forEach((inv, i) => (debt[inv.debtor] = (debt[inv.debtor] ?? 0) + out2[i]!));
    for (const m of demo.members) assert.equal(Math.round((debt[m] ?? 0) * 0.1), demo.round2.budgets_eur[m]);

    const inv2 = invoicesWith(c, out2);
    const b2 = budgetsOf(c, demo.round2.budgets_eur);
    const r2 = solve({ members, invoices: inv2, budgets: b2 });
    assert.deepEqual(xById(c, r2.fills), demo.round2.x_eur);
    assert.equal(r2.closed, BigInt(demo.round2.closed_eur) * EUR);
    assert.equal(r2.cashUsed, BigInt(demo.round2.cash_used_eur) * EUR);
    assert.equal(r2.fills.length, demo.round2.invoices_touched);
    let vaultOut = 0n;
    for (const m of demo.members) {
      const claim = (b2[c.member[m]!] ?? 0n) + r2.nets[c.member[m]!]!;
      assert.equal(claim, BigInt(demo.round2.claims_eur[m]!) * EUR, `round 2 claim of ${m}`);
      vaultOut += claim;
    }
    assert.equal(vaultOut, BigInt(demo.round2.vault_out_eur!) * EUR);
    assert.equal(hasNegativeResidualCycle(members, inv2, b2, r2), false);
    assert.equal(r1.closed + r2.closed, BigInt(demo.total_closed_eur) * EUR);

    // settle_round arguments.
    for (const [r, inv] of [[r1, inv1], [r2, inv2]] as const) {
      const args = toSettleArgs(r, inv, (m) => c.mr[m]!);
      assert.ok(args.invoices.length <= 6);
      assert.ok(args.memberRounds.length <= 5);
      for (let i = 1; i < args.invoices.length; i++) assert.ok(compareAddresses(args.invoices[i - 1]!, args.invoices[i]!) < 0);
      for (let i = 1; i < args.memberRounds.length; i++) assert.ok(compareAddresses(args.memberRounds[i - 1]!, args.memberRounds[i]!) < 0);
      args.invoices.forEach((a, i) => {
        const invoice = inv.find((v) => v.address === a)!;
        const leg = args.legs[i]!;
        assert.equal(args.memberRounds[leg.debtorMrIndex], c.mr[invoice.debtor]);
        assert.equal(args.memberRounds[leg.sellerMrIndex], c.mr[invoice.seller]);
        assert.equal(leg.x, r.fills.find((f) => f.invoice === a)!.x);
      });
    }
  });
}
