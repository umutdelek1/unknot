// settle_round transaction as the server sends it (plan section 2).

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  verifySignature,
  type Address,
  type Blockhash,
  type V0CompiledTransactionMessage,
} from "@solana/kit";
import { compareAddresses } from "@unknot/solver";
import { UNKNOT_PROGRAM_ADDRESS, type SettlementPlan } from "@unknot/client";
import { buildSettleTransaction, FALLBACK_CU_LIMIT, limitFromMeasurement } from "../app/api/_lib/settle.ts";
import { COMPUTE_BUDGET_PROGRAM } from "../app/api/_lib/relay-policy.ts";

const key = async () => (await generateKeyPairSigner()).address;

test("CU limit = measured × 1.3 (plan section 2 numbers)", () => {
  assert.equal(limitFromMeasurement(20_380), 26_494);
  assert.equal(limitFromMeasurement(27_776n), 36_109);
  assert.equal(limitFromMeasurement(undefined), FALLBACK_CU_LIMIT);
  assert.equal(limitFromMeasurement(0), FALLBACK_CU_LIMIT);
});

test("demo-sized settle: 6 invoices, 5 MemberRounds, relayer pays, solver signs, fits in one transaction", async () => {
  const [solver, relayer] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
  const memberRounds = (await Promise.all(Array.from({ length: 5 }, key))).sort(compareAddresses) as Address[];
  const invoices = (await Promise.all(Array.from({ length: 6 }, key))).sort(compareAddresses) as Address[];
  const plan = {
    input: { members: [], invoices: [] },
    result: { fills: [], nets: {}, closed: 0n, cashUsed: 0n, objective: 0n },
    args: {
      memberRounds,
      invoices,
      legs: invoices.map((_, i) => ({ debtorMrIndex: i % 5, sellerMrIndex: (i + 1) % 5, x: 1_000_000_000n })),
    },
  } as unknown as SettlementPlan;
  const cluster = await key();
  const round = await key();
  const tx = await buildSettleTransaction({
    plan,
    solver,
    relayer,
    cluster,
    round,
    blockhash: { blockhash: (await key()) as unknown as Blockhash, lastValidBlockHeight: 1n },
    cuLimit: 26_494,
  });
  const wire = getBase64EncodedWireTransaction(tx);
  const bytes = getBase64Encoder().encode(wire);
  assert.equal(bytes.length, 821, "same size as measured in plan section 2");

  const decoded = getTransactionDecoder().decode(bytes);
  for (const s of [relayer, solver]) {
    assert.ok(await verifySignature(s.keyPair.publicKey, decoded.signatures[s.address]!, decoded.messageBytes));
  }
  const msg = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes) as V0CompiledTransactionMessage;
  assert.equal(msg.staticAccounts[0], relayer.address, "relayer is the fee payer");
  const [limit, price, settle] = msg.instructions;
  assert.equal(msg.staticAccounts[limit!.programAddressIndex], COMPUTE_BUDGET_PROGRAM);
  assert.equal(msg.staticAccounts[price!.programAddressIndex], COMPUTE_BUDGET_PROGRAM);
  assert.equal(msg.staticAccounts[settle!.programAddressIndex], UNKNOT_PROGRAM_ADDRESS);
  const accounts = settle!.accountIndices!.map((i) => msg.staticAccounts[i]);
  assert.deepEqual(accounts, [solver.address, cluster, round, ...memberRounds, ...invoices], "MemberRounds, then invoices");
  // writable: everything except the solver signer is written by settle_round
  const { numSignerAccounts, numReadonlySignerAccounts, numReadonlyNonSignerAccounts } = msg.header;
  const n = msg.staticAccounts.length;
  const isWritable = (i: number) =>
    i < numSignerAccounts ? i < numSignerAccounts - numReadonlySignerAccounts : i < n - numReadonlyNonSignerAccounts;
  for (const i of settle!.accountIndices!.slice(1)) assert.ok(isWritable(i), `${msg.staticAccounts[i]} is writable`);
});
