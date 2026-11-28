// What the screens show is computed from chain accounts (DESIGN §2.5: no hard-coded demo figures).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Address } from "@solana/kit";
import { InvoiceStatus, MemberStatus, RoundState, type Invoice, type Keyed, type Member, type MemberRound, type Round } from "@unknot/client";
import {
  cashUsed,
  clusterDebt,
  claimAmount,
  daysSinceDue,
  debtMatrix,
  decodeFixed,
  eligibleInvoices,
  secondsUntilEligible,
  memberTotals,
  railCurrent,
  roundPhase,
  slipState,
  sortMembers,
  totalOutstanding,
} from "../lib/sandbox/derive.ts";

const A = (s: string) => s as Address;
const pad = (text: string, n: number) => Uint8Array.from([...new TextEncoder().encode(text), ...new Array(n - new TextEncoder().encode(text).length).fill(0)]);
const EUR = 1_000_000n;

const member = (address: string, name: string, ops = address + "-ops"): Keyed<Member> => ({
  address: A(address),
  data: { name: pad(name, 32), vat: pad("BE0", 16), opsKey: A(ops), admin: A("admin"), payoutOwner: A("admin"), status: MemberStatus.Active, bump: 0, cluster: A("c"), vatHash: new Uint8Array(32), discriminator: new Uint8Array(8) } as unknown as Member,
});
const invoice = (address: string, debtor: string, seller: string, amount: bigint, extra: Partial<Invoice> = {}): Keyed<Invoice> => ({
  address: A(address),
  data: { debtor: A(debtor), seller: A(seller), amount, outstanding: amount, status: InvoiceStatus.Accepted, acceptedAt: 1_000n, dueTs: 0n, ...extra } as unknown as Invoice,
});

const M = member("M", "Mfg"), S = member("S", "Steel"), L = member("L", "Logistics");

test("decodeFixed stops at the first zero byte and reads UTF-8", () => {
  assert.equal(decodeFixed(pad("Zonnebeke Distributie BV", 32)), "Zonnebeke Distributie BV");
  assert.equal(decodeFixed(pad("Café", 32)), "Café");
  assert.equal(decodeFixed(new Uint8Array(32)), "");
});

test("totals and matrix count accepted invoices only, from outstanding", () => {
  const invs = [
    invoice("i1", "M", "S", 48_000n * EUR),
    invoice("i2", "S", "L", 9_000n * EUR, { outstanding: 4_000n * EUR }),
    invoice("i3", "L", "M", 5_000n * EUR, { status: InvoiceStatus.Created }),
    invoice("i4", "L", "M", 7_000n * EUR, { status: InvoiceStatus.Vetoed }),
    invoice("i5", "M", "L", 3_000n * EUR, { outstanding: 0n }),
  ];
  const t = memberTotals([M, S, L], invs);
  assert.deepEqual(t.get(A("M")), { owes: 48_000n * EUR, owed: 0n });
  assert.deepEqual(t.get(A("S")), { owes: 4_000n * EUR, owed: 48_000n * EUR });
  assert.deepEqual(t.get(A("L")), { owes: 0n, owed: 4_000n * EUR });
  assert.deepEqual(totalOutstanding(invs), { amount: 52_000n * EUR, count: 2, awaiting: 1 });
  assert.deepEqual(debtMatrix([M, S, L], invs), [
    [0n, 48_000n * EUR, 0n],
    [0n, 0n, 4_000n * EUR],
    [0n, 0n, 0n],
  ]);
});

test("an empty chain gives zeros, never invented figures", () => {
  assert.deepEqual(totalOutstanding([]), { amount: 0n, count: 0, awaiting: 0 });
  assert.deepEqual(debtMatrix([], []), []);
});

test("members sort by preferred ops keys, then by chain name", () => {
  const order = sortMembers([S, L, M], [M.data.opsKey, S.data.opsKey]).map((m) => m.address);
  assert.deepEqual(order, ["M", "S", "L"]);
  assert.deepEqual(sortMembers([S, L, M]).map((m) => m.address), ["L", "M", "S"]);
});

test("slip state follows chain status and the chain clock", () => {
  const delay = 15n;
  const base = invoice("i", "M", "S", 100n * EUR).data; // acceptedAt 1000
  assert.deepEqual(slipState({ ...base, status: InvoiceStatus.Created }, delay, 1_000), { status: "created", eligibleInSeconds: null });
  assert.deepEqual(slipState(base, delay, 1_005), { status: "eligible", eligibleInSeconds: 10 });
  assert.deepEqual(slipState(base, delay, 1_015), { status: "accepted", eligibleInSeconds: null });
  assert.deepEqual(slipState(base, delay, null), { status: "accepted", eligibleInSeconds: null });
  assert.equal(slipState({ ...base, outstanding: 40n * EUR }, delay, 2_000).status, "partial");
  assert.equal(slipState({ ...base, outstanding: 0n }, delay, 2_000).status, "settled");
  assert.equal(slipState({ ...base, status: InvoiceStatus.Vetoed }, delay, 2_000).status, "vetoed");
});

test("days since due use the chain clock", () => {
  assert.equal(daysSinceDue(0n, 86_400 * 3 + 5), 3);
  assert.equal(daysSinceDue(100n, 50), -1);
  assert.equal(daysSinceDue(0n, null), null);
});

const round = (state: Round["state"], extra: Partial<Round> = {}): Round =>
  ({ state, fundingDeadline: 1_030n, settleDeadline: 1_630n, totalX: 0n, totalBudget: 0n, ...extra }) as Round;
const mr = (member: string, budget: bigint, net: bigint, claimed = false): Keyed<MemberRound> => ({
  address: A(`mr-${member}`),
  data: { member: A(member), budget, net, claimed } as unknown as MemberRound,
});

test("claim amounts: budget + net when settled, budget when aborted, none while funding", () => {
  assert.equal(claimAmount(round(RoundState.Settled), mr("S", 450n * EUR, 2_650n * EUR).data), 3_100n * EUR);
  assert.equal(claimAmount(round(RoundState.Aborted), mr("S", 450n * EUR, 0n).data), 450n * EUR);
  assert.equal(claimAmount(round(RoundState.Funding), mr("S", 450n * EUR, 0n).data), null);
});

test("cash used is the sum of positive nets", () => {
  assert.equal(cashUsed([mr("a", 0n, 3_100n * EUR), mr("b", 0n, 13_500n * EUR), mr("c", 8_500n * EUR, -8_500n * EUR)]), 16_600n * EUR);
  assert.equal(cashUsed([]), 0n);
});

test("round phase and rail step follow state and the chain clock", () => {
  const funding = round(RoundState.Funding);
  assert.equal(roundPhase(funding, 1_000), "funding");
  assert.equal(roundPhase(funding, 1_030), "closed-funding");
  assert.equal(roundPhase(funding, null), null);
  assert.equal(railCurrent(null, 1_000, false, [], 5), null);
  assert.equal(railCurrent(funding, 1_000, false, [], 5), 1);
  assert.equal(railCurrent(funding, 1_031, false, [], 5), 2);
  assert.equal(railCurrent(funding, 1_031, true, [], 5), 3);
  const settled = round(RoundState.Settled);
  const unclaimed = ["a", "b", "c", "d", "e"].map((m) => mr(m, 0n, 0n));
  assert.equal(railCurrent(settled, 2_000, false, unclaimed, 5), 4);
  assert.equal(railCurrent(settled, 2_000, false, unclaimed.map((m) => ({ ...m, data: { ...m.data, claimed: true } })), 5), 5);
  assert.equal(railCurrent(settled, 2_000, false, unclaimed.slice(0, 4).map((m) => ({ ...m, data: { ...m.data, claimed: true } })), 5), 4);
});

test("eligibility follows the delay and the due date on the chain clock", () => {
  const delay = 15n;
  const a = invoice("a", "M", "S", 10n * EUR, { acceptedAt: 1_000n, dueTs: 500n });
  const b = invoice("b", "S", "L", 10n * EUR, { acceptedAt: 1_010n, dueTs: 500n });
  const notDue = invoice("c", "L", "M", 10n * EUR, { acceptedAt: 900n, dueTs: 5_000n });
  const created = invoice("d", "L", "M", 10n * EUR, { status: InvoiceStatus.Created });
  const all = [a, b, notDue, created];
  assert.deepEqual(eligibleInvoices(all, delay, 1_012).map((i) => i.address), []);
  assert.deepEqual(eligibleInvoices(all, delay, 1_016).map((i) => i.address), ["a"]);
  assert.deepEqual(eligibleInvoices(all, delay, 1_025).map((i) => i.address), ["a", "b"]);
  assert.equal(secondsUntilEligible(all, delay, 1_012), 13);
  assert.equal(secondsUntilEligible([a], delay, 1_020), null);
  assert.deepEqual(eligibleInvoices(all, delay, null), []);
  assert.equal(secondsUntilEligible(all, delay, null), null);
});

test("clusterDebt: invoiced → outstanding over accepted invoices (SPEC demo step 5, 199,000 → 128,100)", () => {
  const invoices = [
    invoice("i1", "M", "S", 10_000n * EUR, { outstanding: 1_000n * EUR }),
    invoice("i2", "S", "L", 5_000n * EUR, { outstanding: 0n }),
    invoice("i3", "L", "M", 2_000n * EUR),
    invoice("i4", "L", "M", 7_000n * EUR, { status: InvoiceStatus.Vetoed }),
    invoice("i5", "L", "M", 3_000n * EUR, { status: InvoiceStatus.Created }),
  ];
  assert.deepEqual(clusterDebt(invoices), { invoiced: 17_000n * EUR, outstanding: 3_000n * EUR });
  assert.deepEqual(clusterDebt([]), { invoiced: 0n, outstanding: 0n });
});
