// Budget rules of POST /api/sandbox/fund: caps, whole cents, unknown members.

import assert from "node:assert/strict";
import { test } from "node:test";
import { budgetCap, MAX_BUDGET_PER_MEMBER, resolveBudgets, type FundMember } from "../app/api/_lib/fund.ts";
import { BadRequest } from "../app/api/_lib/http.ts";

const EUR = 1_000_000n;
const members: FundMember[] = [
  { member: "M", opsKey: "opsM", debt: 85_000n * EUR },
  { member: "S1", opsKey: "opsS1", debt: 12_000n * EUR },
  { member: "L", opsKey: "opsL", debt: 0n },
  { member: "Big", opsKey: "opsBig", debt: 5_000_000n * EUR },
];
const defaults = new Map<string, bigint>([["M", 8_500n * EUR], ["S1", 1_200n * EUR], ["L", 0n], ["Big", 500_000n * EUR]]);

test("the cap is the smaller of 100,000 tEURC and the remaining debt", () => {
  assert.equal(budgetCap(12_000n * EUR), 12_000n * EUR);
  assert.equal(budgetCap(5_000_000n * EUR), MAX_BUDGET_PER_MEMBER);
  assert.equal(budgetCap(0n), 0n);
});

test("without a request the chain-derived defaults apply (members at 0 are left out)", () => {
  const plan = resolveBudgets(members.slice(0, 3), undefined, defaults);
  assert.deepEqual(plan.map((p) => [p.member.member, p.amount]), [["M", 8_500n * EUR], ["S1", 1_200n * EUR]]);
});

test("a request replaces the defaults; members it leaves out get nothing", () => {
  const plan = resolveBudgets(members, { M: "5000000000", S1: "0" }, defaults);
  assert.deepEqual(plan.map((p) => [p.member.member, p.amount]), [["M", 5_000n * EUR]]);
  assert.deepEqual(resolveBudgets(members, {}, defaults), []);
});

test("above the cap, fractions of a cent, malformed amounts and strangers are refused", () => {
  const bad = (budgets: unknown) => assert.throws(() => resolveBudgets(members, budgets, defaults), BadRequest);
  bad({ S1: String(12_000n * EUR + 10_000n) }); // above the member's debt
  bad({ Big: String(MAX_BUDGET_PER_MEMBER + 10_000n) }); // above 100,000 tEURC
  bad({ L: "10000" }); // nothing owed, nothing to fund
  bad({ M: "10001" }); // not a whole cent
  bad({ M: "-5" });
  bad({ M: "1.5" });
  bad({ M: 5000 });
  bad({ Mallory: "10000" });
  bad(["M"]);
  bad("M");
  // exactly at the cap is fine
  assert.equal(resolveBudgets(members, { Big: String(MAX_BUDGET_PER_MEMBER) }, defaults)[0]?.amount, MAX_BUDGET_PER_MEMBER);
});

// Security review 2, H-1: "once per round" must not rest on accounts the visitor can empty and close.
import { checkOnceThisRound, type OpsAccount } from "../app/api/_lib/fund.ts";
import { Conflict } from "../app/api/_lib/http.ts";
import { MAX_SANDBOX_MEMBERS, requireRelayerFloor } from "../app/api/_lib/sandbox-limits.ts";
import { RelayRejection } from "../app/api/_lib/relay-policy.ts";
import { RELAYER_MIN_BALANCE } from "../app/api/_lib/relay.ts";

const ops = (member: string, patch: Partial<OpsAccount> = {}): OpsAccount => ({ member, exists: false, amount: 0n, closedBefore: false, ...patch });
const conflict = (code: string) => (e: unknown) => {
  assert.ok(e instanceof Conflict, String(e));
  assert.equal(e.code, code);
  return true;
};

test("H-1: a round is funded once; an ops account that still holds tokens means it was", () => {
  checkOnceThisRound([ops("M"), ops("S1")], 2n);
  checkOnceThisRound([ops("M", { exists: true }), ops("S1", { exists: true })], 3n);
  assert.throws(() => checkOnceThisRound([ops("M", { exists: true, amount: 1n }), ops("S1")], 2n), conflict("AlreadyFunded"));
});

test("H-1: an ops account that was closed is not created and paid for again", () => {
  assert.throws(() => checkOnceThisRound([ops("M"), ops("S1", { closedBefore: true })], 2n), conflict("AccountClosed"));
});

test("H-1: the faucet funds at most the sandbox's five members", () => {
  checkOnceThisRound(Array.from({ length: MAX_SANDBOX_MEMBERS }, (_, i) => ops(`m${i}`)), 2n);
  assert.throws(() => checkOnceThisRound(Array.from({ length: MAX_SANDBOX_MEMBERS + 1 }, (_, i) => ops(`m${i}`)), 2n), BadRequest);
});

test("H-1: server routes that spend relayer SOL stop at the relayer floor, like the relay", async () => {
  await requireRelayerFloor(async () => RELAYER_MIN_BALANCE);
  await assert.rejects(requireRelayerFloor(async () => RELAYER_MIN_BALANCE - 1n), (e: unknown) => {
    assert.ok(e instanceof RelayRejection);
    assert.equal(e.code, "RELAYER_LOW_BALANCE");
    assert.equal(e.status, 503);
    return true;
  });
});
