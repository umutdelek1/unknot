// 500 random small clusters: invariants of docs/SPEC.md "Değişmezler" that the solver must
// respect, plus an independent optimality certificate (no negative residual cycle).
import { test } from "node:test";
import assert from "node:assert/strict";
import { CENT, compareAddresses, solve } from "../src/index.ts";
import { hasNegativeResidualCycle, randomCase } from "./helpers.ts";

test("500 random cases: invariants and optimality", () => {
  for (let seed = 1; seed <= 500; seed++) {
    const input = randomCase(seed);
    const res = solve(input);
    const budgets = input.budgets!;

    let sumNet = 0n;
    for (const m of input.members) {
      const net = res.nets[m]!;
      sumNet += net;
      assert.ok(net >= -budgets[m]!, `seed ${seed}: net >= -budget`);
      assert.ok(budgets[m]! + net >= 0n, `seed ${seed}: claim >= 0`);
    }
    assert.equal(sumNet, 0n, `seed ${seed}: Σnet = 0`);

    let closed = 0n;
    const byAddr = new Map(input.invoices.map((i) => [i.address, i]));
    res.fills.forEach((f, i) => {
      const inv = byAddr.get(f.invoice)!;
      assert.ok(f.x > 0n && f.x <= inv.outstanding, `seed ${seed}: 0 < x <= outstanding`);
      assert.equal(f.x % CENT, 0n, `seed ${seed}: cent multiple`);
      if (i > 0) assert.ok(compareAddresses(res.fills[i - 1]!.invoice, f.invoice) < 0, `seed ${seed}: sorted`);
      closed += f.x;
    });
    assert.equal(res.closed, closed);

    assert.equal(hasNegativeResidualCycle(input.members, input.invoices, budgets, res), false, `seed ${seed}: optimal`);

    // Same input in a different order gives the identical result (determinism).
    const shuffled = solve({ ...input, members: [...input.members].reverse(), invoices: [...input.invoices].reverse() });
    assert.deepEqual(shuffled, res, `seed ${seed}: order independent`);
  }
});
