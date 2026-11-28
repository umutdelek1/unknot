// Plan 6a-7: init_cluster, open_round and settle_round are built, signed and
// sent by the server from its own routes. /api/relay refuses them in every
// mode, before simulation, even when the simulation would succeed.

import assert from "node:assert/strict";
import { test } from "node:test";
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
  getInitClusterInstruction,
  getOpenRoundInstruction,
  getSettleRoundInstruction,
  unknotErrorName,
  unknotInstructionAccountNames,
  unknotInstructionName,
  UNKNOT_PROGRAM_ADDRESS,
} from "@unknot/client";
import { relayTransaction, type RelayRpc } from "../app/api/_lib/relay.ts";
import { COMPUTE_BUDGET_PROGRAM, RelayRejection, SERVER_INSTRUCTIONS } from "../app/api/_lib/relay-policy.ts";

const SOL = 1_000_000_000n;
const policy = {
  unknotProgram: UNKNOT_PROGRAM_ADDRESS,
  unknotAccountNames: unknotInstructionAccountNames,
  unknotInstructionName,
  unknotErrorName,
};
const key = async (): Promise<Address> => (await generateKeyPairSigner()).address;

async function wireOf(relayer: Address, instructions: Instruction[], signers: KeyPairSigner[]): Promise<string> {
  const blockhash = { blockhash: (await key()) as unknown as Blockhash, lastValidBlockHeight: 1_000n };
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(relayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return getBase64EncodedWireTransaction(await partiallySignTransaction(signers.map((s) => s.keyPair), compileTransaction(message)));
}

/** A ledger whose simulation always succeeds and costs nothing: only the static rule can refuse. */
function okLedger() {
  const ledger = {
    simulated: 0,
    sent: 0,
    getBalance: async () => 10n * SOL,
    simulate: async () => {
      ledger.simulated += 1;
      return { err: null, logs: [], innerInstructions: [], relayerLamportsAfter: 10n * SOL };
    },
    send: async () => {
      ledger.sent += 1;
      return "1111111111111111111111111111111111111111111111111111111111111111" as Signature;
    },
  } satisfies RelayRpc & { simulated: number; sent: number };
  return ledger;
}

test("the server's instructions are the three plan 6a-7 templates", () => {
  assert.deepEqual([...SERVER_INSTRUCTIONS].sort(), ["InitCluster", "OpenRound", "SettleRound"]);
});

test("init_cluster, open_round and settle_round are refused in every mode, before simulation", async () => {
  const relayer = await generateKeyPairSigner();
  const operator = await generateKeyPairSigner();
  const mint = await key();
  const initCluster = getInitClusterInstruction({
    operator,
    payer: createNoopSigner(relayer.address),
    cluster: await key(),
    mint,
    clusterId: 7n,
    eligibilityDelayS: 1n,
    minWindowS: 1n,
  });
  const openRound = getOpenRoundInstruction({
    operator,
    payer: createNoopSigner(relayer.address),
    cluster: await key(),
    round: await key(),
    mint,
    vault: await key(),
    solver: await key(),
    fundingWindowS: 60n,
    settleWindowS: 60n,
  });
  const settle = getSettleRoundInstruction({ solver: operator, cluster: await key(), round: await key(), legs: [] });
  const budget: Instruction = { programAddress: COMPUTE_BUDGET_PROGRAM, data: new Uint8Array([2, 0x40, 0x0d, 0x03, 0x00]) };

  const cases: [string, Instruction[], string][] = [
    ["init_cluster", [initCluster], "InitCluster"],
    ["open_round", [openRound], "OpenRound"],
    ["settle_round", [settle], "SettleRound"],
    ["settle_round after a compute budget", [budget, settle], "SettleRound"],
  ];
  for (const [label, ixs, name] of cases) {
    for (const attack of [false, true]) {
      const ledger = okLedger();
      const wire = await wireOf(relayer.address, ixs, [operator]);
      await assert.rejects(relayTransaction(wire, { rpc: ledger, relayer, policy }, { attack }), (e: unknown) => {
        assert.ok(e instanceof RelayRejection, `${label}: expected RelayRejection, got ${String(e)}`);
        assert.equal(e.code, "SERVER_INSTRUCTION", `${label}, attack=${attack}: ${e.message}`);
        assert.match(e.message, new RegExp(name));
        return true;
      });
      assert.equal(ledger.simulated, 0, `${label}, attack=${attack}: refused before simulation`);
      assert.equal(ledger.sent, 0, `${label}, attack=${attack}: nothing sent`);
    }
  }
});
