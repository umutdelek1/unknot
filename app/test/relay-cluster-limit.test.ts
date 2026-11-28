// Plan 6a-6: besides the per-IP limit in the route, the relayer limits relayed
// transactions per cluster, so many IPs cannot drain the relayer through one
// cluster. Instructions without a cluster account are scoped by their Member.

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import {
  getAcceptInvoiceInstruction,
  getCreateInvoiceInstruction,
  unknotErrorName,
  unknotInstructionAccountNames,
  unknotInstructionName,
  UNKNOT_PROGRAM_ADDRESS,
} from "@unknot/client";
import { resetRateLimits } from "../app/api/_lib/rate-limit.ts";
import { RELAY_CLUSTER_LIMIT_PER_MINUTE, relayTransaction, type RelayRpc } from "../app/api/_lib/relay.ts";
import { RelayRejection } from "../app/api/_lib/relay-policy.ts";

const SOL = 1_000_000_000n;
const policy = {
  unknotProgram: UNKNOT_PROGRAM_ADDRESS,
  unknotAccountNames: unknotInstructionAccountNames,
  unknotInstructionName,
  unknotErrorName,
};
const key = async (): Promise<Address> => (await generateKeyPairSigner()).address;

let relayer: KeyPairSigner;
let ops: KeyPairSigner;
beforeEach(async () => {
  resetRateLimits();
  delete process.env.UNKNOT_RELAY_CLUSTER_LIMIT_PER_MINUTE;
  relayer = await generateKeyPairSigner();
  ops = await generateKeyPairSigner();
});

async function wireOf(instructions: Instruction[]): Promise<string> {
  const blockhash = { blockhash: (await key()) as unknown as Blockhash, lastValidBlockHeight: 1_000n };
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(relayer.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return getBase64EncodedWireTransaction(await partiallySignTransaction([ops.keyPair], compileTransaction(message)));
}

async function createInvoice(cluster: Address): Promise<string> {
  return wireOf([
    getCreateInvoiceInstruction({
      sellerOps: ops,
      payer: createNoopSigner(relayer.address),
      cluster,
      seller: await key(),
      debtor: await key(),
      invoice: await key(),
      invKey: new Uint8Array(32),
      amount: 1_000_000_000n,
      dueTs: 0n,
      ublHash: new Uint8Array(32),
    }),
  ]);
}

function okRpc(): RelayRpc & { simulated: number; sent: number } {
  const rpc = {
    simulated: 0,
    sent: 0,
    getBalance: async () => 10n * SOL,
    simulate: async () => {
      rpc.simulated += 1;
      return { err: null, logs: [], innerInstructions: [], relayerLamportsAfter: 10n * SOL };
    },
    send: async () => {
      rpc.sent += 1;
      return "1111111111111111111111111111111111111111111111111111111111111111" as Signature;
    },
  };
  return rpc;
}

async function relayMany(wires: string[], rpc: RelayRpc, limit?: number): Promise<number> {
  let ok = 0;
  for (const wire of wires) {
    await relayTransaction(wire, { rpc, relayer, policy }, limit === undefined ? {} : { clusterLimitPerMinute: limit });
    ok += 1;
  }
  return ok;
}

async function rejectsRateLimited(promise: Promise<unknown>): Promise<void> {
  await assert.rejects(promise, (e: unknown) => {
    assert.ok(e instanceof RelayRejection, String(e));
    assert.equal(e.code, "RATE_LIMITED", e.message);
    assert.equal(e.status, 429);
    return true;
  });
}

test("per cluster: the request over the limit is refused before simulation; other clusters are unaffected", async () => {
  const [busy, other] = [await key(), await key()];
  const rpc = okRpc();
  const wires = await Promise.all(Array.from({ length: 5 }, () => createInvoice(busy)));
  assert.equal(await relayMany(wires, rpc, 5), 5);
  const before = rpc.simulated;
  await rejectsRateLimited(relayTransaction(await createInvoice(busy), { rpc, relayer, policy }, { clusterLimitPerMinute: 5 }));
  assert.equal(rpc.simulated, before, "not simulated");
  assert.equal(rpc.sent, 5, "not sent");
  // Another cluster has its own budget.
  await relayTransaction(await createInvoice(other), { rpc, relayer, policy }, { clusterLimitPerMinute: 5 });
});

test("per cluster: default limit, overridable by UNKNOT_RELAY_CLUSTER_LIMIT_PER_MINUTE", async () => {
  const cluster = await key();
  const rpc = okRpc();
  const wires = await Promise.all(Array.from({ length: RELAY_CLUSTER_LIMIT_PER_MINUTE }, () => createInvoice(cluster)));
  assert.equal(await relayMany(wires, rpc), RELAY_CLUSTER_LIMIT_PER_MINUTE);
  await rejectsRateLimited(relayTransaction(await createInvoice(cluster), { rpc, relayer, policy }));

  resetRateLimits();
  process.env.UNKNOT_RELAY_CLUSTER_LIMIT_PER_MINUTE = "2";
  const small = await key();
  assert.equal(await relayMany([await createInvoice(small), await createInvoice(small)], rpc), 2);
  await rejectsRateLimited(relayTransaction(await createInvoice(small), { rpc, relayer, policy }));
});

test("per cluster: accept_invoice names no cluster and is scoped by its debtor Member", async () => {
  const debtor = await key();
  const accept = async () =>
    wireOf([getAcceptInvoiceInstruction({ debtorOps: ops, debtor, invoice: await key() })]);
  const rpc = okRpc();
  assert.equal(await relayMany([await accept(), await accept()], rpc, 2), 2);
  await rejectsRateLimited(relayTransaction(await accept(), { rpc, relayer, policy }, { clusterLimitPerMinute: 2 }));
  // Another debtor still goes through.
  await relayTransaction(
    await wireOf([getAcceptInvoiceInstruction({ debtorOps: ops, debtor: await key(), invoice: await key() })]),
    { rpc, relayer, policy },
    { clusterLimitPerMinute: 2 },
  );
});

test("per cluster: transactions that fail simulation do not use up the cluster's limit (security review 2, M-1)", async () => {
  const victim = await key();
  // A non-member names the victim's cluster; the program refuses it, so the simulation fails and nothing is sent.
  const failing: RelayRpc & { simulated: number; sent: number } = {
    ...okRpc(),
    simulated: 0,
    sent: 0,
    simulate: async () => {
      failing.simulated += 1;
      return { err: { InstructionError: [0, { Custom: 6006 }] }, logs: [], innerInstructions: [], relayerLamportsAfter: 10n * SOL };
    },
  };
  for (let i = 0; i < 5; i++) {
    await assert.rejects(relayTransaction(await createInvoice(victim), { rpc: failing, relayer, policy }, { clusterLimitPerMinute: 5 }), (e: unknown) => {
      assert.ok(e instanceof RelayRejection);
      assert.notEqual(e.code, "RATE_LIMITED");
      return true;
    });
  }
  assert.equal(failing.simulated, 5);
  assert.equal(failing.sent, 0);
  // The cluster's own members still get through, up to the limit.
  const rpc = okRpc();
  const wires = await Promise.all(Array.from({ length: 5 }, () => createInvoice(victim)));
  assert.equal(await relayMany(wires, rpc, 5), 5);
  await rejectsRateLimited(relayTransaction(await createInvoice(victim), { rpc, relayer, policy }, { clusterLimitPerMinute: 5 }));
});

test("per cluster: create_invoice stops at the sandbox's invoice cap, counted on chain (security review 2, M-4)", async () => {
  const { MAX_SANDBOX_INVOICES } = await import("../app/api/_lib/sandbox-limits.ts");
  const cluster = await key();
  const withCount = (count: number) => Object.assign(okRpc(), { invoiceCount: async (c: Address) => (c === cluster ? count : 0) });
  // Below the cap: relayed.
  const below = withCount(MAX_SANDBOX_INVOICES - 1);
  await relayTransaction(await createInvoice(cluster), { rpc: below, relayer, policy });
  assert.equal(below.sent, 1);
  // At the cap: refused before simulation, nothing sent.
  const full = withCount(MAX_SANDBOX_INVOICES);
  await assert.rejects(relayTransaction(await createInvoice(cluster), { rpc: full, relayer, policy }), (e: unknown) => {
    assert.ok(e instanceof RelayRejection, String(e));
    assert.equal(e.code, "SANDBOX_LIMIT");
    assert.equal(e.status, 409);
    return true;
  });
  assert.equal(full.simulated, 0);
  assert.equal(full.sent, 0);
  // Two create_invoice in one transaction count as two.
  const two = await wireOf(
    await Promise.all([0, 1].map(async () =>
      getCreateInvoiceInstruction({
        sellerOps: ops, payer: createNoopSigner(relayer.address), cluster, seller: await key(), debtor: await key(),
        invoice: await key(), invKey: new Uint8Array(32), amount: 1_000_000_000n, dueTs: 0n, ublHash: new Uint8Array(32),
      }),
    )),
  );
  await assert.rejects(relayTransaction(two, { rpc: withCount(MAX_SANDBOX_INVOICES - 1), relayer, policy }), /at most/);
});
