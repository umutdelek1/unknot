import assert from "node:assert/strict";
import { test } from "node:test";
import { tokenAccountAmount } from "../src/token-account.ts";

test("amount is the u64 at offset 64", () => {
  const data = new Uint8Array(165);
  new DataView(data.buffer).setBigUint64(64, 8_500_000_000n, true);
  assert.equal(tokenAccountAmount(data), 8_500_000_000n);
  assert.equal(tokenAccountAmount(new Uint8Array(165)), 0n);
  // a view into a larger buffer
  const big = new Uint8Array(400);
  new DataView(big.buffer).setBigUint64(100 + 64, 7n, true);
  assert.equal(tokenAccountAmount(big.subarray(100, 265)), 7n);
  assert.throws(() => tokenAccountAmount(new Uint8Array(10)), RangeError);
});
