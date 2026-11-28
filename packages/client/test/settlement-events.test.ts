import assert from "node:assert/strict";
import { test } from "node:test";
import { getBase64Decoder, type Address, type ReadonlyUint8Array } from "@solana/kit";
import { getBudgetDepositedEventEncoder } from "../src/generated/events/budgetDeposited.ts";
import { getRoundSettledEventEncoder } from "../src/generated/events/roundSettled.ts";
import { parseRoundSettled } from "../src/settlement-events.ts";

const A = "11111111111111111111111111111112" as Address;
const B = "11111111111111111111111111111113" as Address;
const log = (bytes: ReadonlyUint8Array) => `Program data: ${getBase64Decoder().decode(bytes)}`;

test("parseRoundSettled reads the event from the program's log lines and skips everything else", async () => {
  const settled = getRoundSettledEventEncoder().encode({
    round: A,
    invoices: [
      { invoice: A, x: 9_000_000_000n, prevOutstanding: 48_000_000_000n },
      { invoice: B, x: 3_000_000n, prevOutstanding: 3_000_000n },
    ],
    totalX: 9_003_000_000n,
  });
  const other = getBudgetDepositedEventEncoder().encode({ round: A, member: B, amount: 1n, budget: 1n });
  const { UNKNOT_PROGRAM_ADDRESS: unknot } = await import("../src/generated/programs/index.ts");
  const logs = [`Program ${unknot} invoke [1]`, "Program log: Instruction: SettleRound", log(other), "Program data: not base64!!", log(settled), `Program ${unknot} success`];
  const event = parseRoundSettled(logs);
  assert.ok(event);
  assert.equal(event.round, A);
  assert.equal(event.totalX, 9_003_000_000n);
  assert.deepEqual(event.invoices.map((i) => [i.invoice, i.x, i.prevOutstanding]), [
    [A, 9_000_000_000n, 48_000_000_000n],
    [B, 3_000_000n, 3_000_000n],
  ]);
  assert.equal(parseRoundSettled([`Program ${unknot} invoke [1]`, log(other)]), null);
  assert.equal(parseRoundSettled(null), null);
  assert.equal(parseRoundSettled([]), null);
});

test("a RoundSettled-shaped Program data line written by another program is ignored (security review 2, L-1)", async () => {
  const { UNKNOT_PROGRAM_ADDRESS } = await import("../src/generated/programs/index.ts");
  const fake = getRoundSettledEventEncoder().encode({ round: A, invoices: [{ invoice: B, x: 5_000_000_000n, prevOutstanding: 5_000_000_000n }], totalX: 5_000_000_000n });
  const other = "Fake1111111111111111111111111111111111111111";
  const forged = [`Program ${other} invoke [1]`, log(fake), `Program ${other} success`];
  assert.equal(parseRoundSettled(forged), null, "another program's log line");
  // Inside unknot's own frame it is read.
  const real = [`Program ${UNKNOT_PROGRAM_ADDRESS} invoke [1]`, "Program log: Instruction: SettleRound", log(fake), `Program ${UNKNOT_PROGRAM_ADDRESS} success`];
  assert.equal(parseRoundSettled(real)?.totalX, 5_000_000_000n);
});
