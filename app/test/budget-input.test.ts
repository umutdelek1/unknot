import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEuroInput, toEuroInput } from "../lib/sandbox/budget-input.ts";

test("euro text ↔ base units", () => {
  assert.equal(parseEuroInput("8500"), 8_500_000_000n);
  assert.equal(parseEuroInput("8,500.5"), 8_500_500_000n);
  assert.equal(parseEuroInput(" 0.45 "), 450_000n);
  assert.equal(parseEuroInput("0"), 0n);
  for (const bad of ["", "-1", "1.234", "abc", "1e3", ".5", "1.", "1 000"]) assert.equal(parseEuroInput(bad), null, bad);
  assert.equal(toEuroInput(8_500_000_000n), "8500");
  assert.equal(toEuroInput(450_000n), "0.45");
  assert.equal(toEuroInput(8_500_500_000n), "8500.50");
  assert.equal(parseEuroInput(toEuroInput(6_450_000_000n)), 6_450_000_000n);
});
