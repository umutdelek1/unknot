import { test } from "node:test";
import assert from "node:assert/strict";
import { base58Decode, base58Encode, CENT, solve, SolverInputError, TooManyInvoicesError } from "../src/index.ts";
import { fakeAddress, rng } from "./helpers.ts";

test("base58 round-trips and decodes known program ids", () => {
  const r = rng(9);
  for (let i = 0; i < 200; i++) {
    const a = fakeAddress(r);
    assert.equal(base58Encode(base58Decode(a)), a);
    assert.equal(base58Decode(a).length, 32);
  }
  assert.deepEqual(base58Decode("11111111111111111111111111111111"), new Uint8Array(32));
  assert.deepEqual(
    Array.from(base58Decode("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")),
    [6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237, 95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169],
  );
});

/** A ring of 7 members, each owing the next: the optimum closes all 7 invoices. */
function ring(days: number[]) {
  const r = rng(11);
  const members = days.map(() => fakeAddress(r));
  const invoices = days.map((d, i) => ({
    address: fakeAddress(r),
    debtor: members[i]!,
    seller: members[(i + 1) % days.length]!,
    outstanding: 100n * CENT,
    daysOverdue: d,
  }));
  return { members, invoices };
}

test("more than 6 invoices: error by default", () => {
  const { members, invoices } = ring([1, 2, 3, 4, 5, 6, 7]);
  assert.throws(() => solve({ members, invoices }), (e: unknown) => e instanceof TooManyInvoicesError && e.touched === 7 && e.limit === 6);
});

test("more than 6 invoices: oldest-first keeps at most 6, most overdue first", () => {
  // A 7-cycle plus a 2-cycle between the two newest-day members would still need re-solving.
  const { members, invoices } = ring([1, 2, 3, 4, 5, 6, 7]);
  const res = solve({ members, invoices, limitMode: "oldest-first" });
  assert.ok(res.fills.length <= 6);
  const kept = new Set(res.fills.map((f) => f.invoice));
  // The dropped invoice is the newest one; with it gone the ring is broken and nothing closes without cash.
  assert.equal(kept.has(invoices[0]!.address), false);
  assert.equal(res.closed, 0n);
  // With cash the remaining chain can close.
  const budgets = Object.fromEntries(members.map((m) => [m, 100n * CENT]));
  const withCash = solve({ members, invoices, budgets, limitMode: "oldest-first" });
  assert.ok(withCash.fills.length <= 6 && withCash.closed > 0n);
});

test("input validation", () => {
  const r = rng(3);
  const a = fakeAddress(r);
  const b = fakeAddress(r);
  const base = { address: fakeAddress(r), debtor: a, seller: b, outstanding: 100n * CENT, daysOverdue: 1 };
  const bad = [
    { ...base, outstanding: 100n * CENT + 1n },
    { ...base, seller: a },
    { ...base, debtor: fakeAddress(r) },
    { ...base, daysOverdue: -1 },
    { ...base, daysOverdue: 1.5 },
  ];
  for (const inv of bad) assert.throws(() => solve({ members: [a, b], invoices: [inv] }), SolverInputError);
  assert.throws(() => solve({ members: [a, a], invoices: [] }), SolverInputError);
  assert.throws(() => solve({ members: [a, b], invoices: [base, base] }), SolverInputError);
  assert.throws(() => solve({ members: [a, b], invoices: [base], budgets: { [a]: -1n } }), SolverInputError);
});

test("zero outstanding invoices are ignored; empty input settles nothing", () => {
  const r = rng(5);
  const a = fakeAddress(r);
  const b = fakeAddress(r);
  const res = solve({ members: [a, b], invoices: [{ address: fakeAddress(r), debtor: a, seller: b, outstanding: 0n, daysOverdue: 3 }] });
  assert.deepEqual(res.fills, []);
  assert.equal(res.closed, 0n);
  assert.equal(solve({ members: [], invoices: [] }).closed, 0n);
});
