// Fraud desk, browser side (app/lib/sandbox/attacks.ts): when each attempt is open, and the fake invoice of the
// "ineligible" attempt (spec audit 2026-11-28, items 3 and 6).

import assert from "node:assert/strict";
import { test } from "node:test";
import { ATTACKS, attackAvailable, FAKE_INVOICE_DUE_DAYS, fakeInvoiceDueTs, vetoUntilDone } from "../lib/sandbox/attacks.ts";

const ids = ATTACKS.map((a) => a.id);

test("every attempt opens when funding has closed and the settle window is still open", () => {
  for (const id of ids) {
    assert.equal(attackAvailable(id, { phase: "closed-funding", settleWindowOpen: true, victimUnclaimed: false }), true, id);
    assert.equal(attackAvailable(id, { phase: "closed-funding", settleWindowOpen: false, victimUnclaimed: true }), false, id);
    assert.equal(attackAvailable(id, { phase: "funding", settleWindowOpen: true, victimUnclaimed: true }), false, id);
    assert.equal(attackAvailable(id, { phase: null, settleWindowOpen: true, victimUnclaimed: true }), false, id);
  }
});

test("SPEC demo step 5: stealing L's payout stays open after the settlement, until L has claimed", () => {
  assert.equal(attackAvailable("claim", { phase: "settled", settleWindowOpen: false, victimUnclaimed: true }), true);
  assert.equal(attackAvailable("claim", { phase: "settled", settleWindowOpen: false, victimUnclaimed: false }), false);
  assert.equal(attackAvailable("claim", { phase: "aborted", settleWindowOpen: false, victimUnclaimed: true }), false);
  // A settled round cannot be settled again: the other three would only show WrongPhase.
  for (const id of ["overbudget", "ineligible", "duplicate"] as const) {
    assert.equal(attackAvailable(id, { phase: "settled", settleWindowOpen: false, victimUnclaimed: true }), false, id);
  }
});

test("the fake invoice is due long after the demo, so a missed veto never lets an honest round close it", () => {
  const now = 1_795_860_000; // 2026-11-28
  const due = fakeInvoiceDueTs(now);
  assert.ok(FAKE_INVOICE_DUE_DAYS >= 365);
  assert.ok(due > BigInt(now) + 365n * 86_400n, "not due within a year");
  assert.equal(due % 86_400n, 0n, "a due date is a day (midnight UTC), like the real invoices");
});

test("the veto is retried while it fails, and a veto that landed without an answer counts", async () => {
  let calls = 0;
  assert.equal(await vetoUntilDone(async () => { calls++; if (calls < 2) throw new Error("blockhash not found"); }, async () => false, 3), true);
  assert.equal(calls, 2);

  calls = 0;
  assert.equal(await vetoUntilDone(async () => { calls++; throw new Error("timeout"); }, async () => calls >= 1, 3), true, "chain says Vetoed");
  assert.equal(calls, 1);

  calls = 0;
  assert.equal(await vetoUntilDone(async () => { calls++; throw new Error("DeadlinePassed"); }, async () => false, 3), false);
  assert.equal(calls, 3);
});
