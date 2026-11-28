import assert from "node:assert/strict";
import { test } from "node:test";
import { getBase64Decoder, type Address, type ReadonlyUint8Array } from "@solana/kit";
import { getBudgetDepositedEventEncoder } from "../src/generated/events/budgetDeposited.ts";
import { getClaimedEventEncoder } from "../src/generated/events/claimed.ts";
import { getInvoiceReducedEventEncoder } from "../src/generated/events/invoiceReduced.ts";
import { getRoundSettledEventEncoder } from "../src/generated/events/roundSettled.ts";
import { getMemberAddedEventEncoder } from "../src/generated/events/memberAdded.ts";
import { UNKNOT_PROGRAM_ADDRESS } from "../src/generated/programs/index.ts";
import { parseUnknotEvents } from "../src/events.ts";

const A = "11111111111111111111111111111112" as Address;
const B = "11111111111111111111111111111113" as Address;
const OTHER = "Other111111111111111111111111111111111111111";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const data = (bytes: ReadonlyUint8Array) => `Program data: ${getBase64Decoder().decode(bytes)}`;
const U = UNKNOT_PROGRAM_ADDRESS;

test("parseUnknotEvents reads the four audit events written by unknot, in order", () => {
  const settled = getRoundSettledEventEncoder().encode({ round: A, invoices: [{ invoice: B, x: 10_000n, prevOutstanding: 20_000n }], totalX: 10_000n });
  const claimed = getClaimedEventEncoder().encode({ round: A, member: B, amount: 5n });
  const deposited = getBudgetDepositedEventEncoder().encode({ round: A, member: B, amount: 7n, budget: 7n });
  const reduced = getInvoiceReducedEventEncoder().encode({ invoice: B, amount: 10_000n, newOutstanding: 0n });
  const memberAdded = getMemberAddedEventEncoder().encode({ cluster: A, member: B, vatHash: new Uint8Array(32), name: new Uint8Array(32), vat: new Uint8Array(16), admin: A, opsKey: A, payoutOwner: A });
  const logs = [
    `Program ${U} invoke [1]`,
    "Program log: Instruction: SettleRound",
    data(settled),
    data(memberAdded), // an unknot event the audit does not read
    "Program data: not base64!!",
    `Program ${TOKEN} invoke [2]`,
    data(claimed), // written by the token program: ignored
    `Program ${TOKEN} success`,
    data(claimed),
    `Program ${U} consumed 20000 of 200000 compute units`,
    `Program ${U} success`,
    `Program ${OTHER} invoke [1]`,
    data(deposited), // another top-level program: ignored
    `Program ${OTHER} success`,
    `Program ${U} invoke [1]`,
    data(deposited),
    data(reduced),
    `Program ${U} success`,
  ];
  const events = parseUnknotEvents(logs);
  assert.deepEqual(events.map((e) => e.name), ["RoundSettled", "Claimed", "BudgetDeposited", "InvoiceReduced"]);
  const [s, c, d, r] = events;
  assert.equal(s!.name === "RoundSettled" && s!.data.totalX, 10_000n);
  assert.equal(c!.name === "Claimed" && c!.data.amount, 5n);
  assert.equal(d!.name === "BudgetDeposited" && d!.data.budget, 7n);
  assert.equal(r!.name === "InvoiceReduced" && r!.data.newOutstanding, 0n);
});

test("parseUnknotEvents: no logs, no events; a Program data line outside any invocation is ignored", () => {
  const claimed = getClaimedEventEncoder().encode({ round: A, member: B, amount: 5n });
  assert.deepEqual(parseUnknotEvents(null), []);
  assert.deepEqual(parseUnknotEvents([]), []);
  assert.deepEqual(parseUnknotEvents([data(claimed)]), []);
});
