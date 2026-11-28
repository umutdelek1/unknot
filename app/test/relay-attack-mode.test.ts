// Attack mode (rule 6a-5) after security review 1, finding M-1.
//
// With attack: true the relayer signs a transaction whose simulation failed,
// without checking its effects (lamport cap, inner instructions). That is safe
// only if the transaction also fails on chain. A time- or state-dependent unknot
// error does not have to: the review's PoC sent
//   [abort_round (DeadlineNotReached), init_cluster x 8 (payer = relayer)]
// in the second before settle_deadline; it landed one bank later, the abort
// succeeded and the relayer paid 8 cluster rents in one transaction, above the
// 0.01 SOL cap. The fake ledger below lands every sent transaction as if its
// error had flipped to success, and charges the relayer what that would cost.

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
  deriveAta,
  getAbortRoundInstruction,
  getClaimInstruction,
  getInitClusterInstruction,
  getOpenRoundInstruction,
  getSettleRoundInstruction,
  unknotErrorName,
  unknotInstructionAccountNames,
  unknotInstructionName,
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
  UNKNOT_PROGRAM_ADDRESS,
} from "@unknot/client";
import { relayTransaction, type RelayRpc } from "../app/api/_lib/relay.ts";
import {
  COMPUTE_BUDGET_PROGRAM,
  decodeTransaction,
  MAX_RELAYER_LAMPORTS_PER_TX,
  RelayRejection,
  SYSTEM_PROGRAM,
  type RelayErrorCode,
} from "../app/api/_lib/relay-policy.ts";

const SOL = 1_000_000_000n;
const policy = {
  unknotProgram: UNKNOT_PROGRAM_ADDRESS,
  unknotAccountNames: unknotInstructionAccountNames,
  unknotInstructionName,
  unknotErrorName,
};

// Rent the relayer pays when the instruction succeeds (plan section 1.2).
const RENT_PAID_BY_PAYER: Record<string, bigint> = {
  InitCluster: 1_844_400n,
  OpenRound: 1_740_000n + 2_039_280n, // Round + vault ATA
  CreateInvoice: 2_296_800n,
  DepositBudget: 1_572_000n,
  Claim: 2_039_280n,
  AddMember: 2_408_640n,
};

const DEADLINE_NOT_REACHED = 6013;
const WRONG_PHASE = 6011;

const key = async (): Promise<Address> => (await generateKeyPairSigner()).address;

async function wireOf(relayer: Address, instructions: Instruction[], signers: KeyPairSigner[]): Promise<string> {
  const blockhash = { blockhash: (await key()) as unknown as Blockhash, lastValidBlockHeight: 1_000n };
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(relayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  return getBase64EncodedWireTransaction(
    await partiallySignTransaction(signers.map((s) => s.keyPair), compileTransaction(message)),
  );
}

/** What the relayer pays if every instruction of `wire` succeeds on chain. */
function spendIfFlipped(wire: string): bigint {
  const { message } = decodeTransaction(wire);
  let spend = BigInt(message.header.numSignerAccounts) * 5_000n;
  for (const ix of message.instructions) {
    if (message.staticAccounts[ix.programAddressIndex] !== UNKNOT_PROGRAM_ADDRESS) continue;
    const data = ix.data ?? new Uint8Array();
    const names = unknotInstructionAccountNames(data) ?? [];
    const payerPos = names.indexOf("payer");
    if (payerPos >= 0 && ix.accountIndices?.[payerPos] === 0) {
      spend += RENT_PAID_BY_PAYER[unknotInstructionName(data) ?? ""] ?? 0n;
    }
  }
  return spend;
}

interface FlipLedger extends RelayRpc {
  simulated: number;
  /** Relayer spend of each sent transaction, assuming its error flipped to success on chain. */
  landed: bigint[];
}

/** Simulation fails with `code` at top-level instruction `index`; on chain the error flips. */
function flipLedger(index: number, code: number): FlipLedger {
  const ledger: FlipLedger = {
    simulated: 0,
    landed: [],
    getBalance: async () => 10n * SOL,
    simulate: async () => {
      ledger.simulated += 1;
      return {
        err: { InstructionError: [index, { Custom: code }] },
        logs: [],
        innerInstructions: [],
        relayerLamportsAfter: 10n * SOL,
      };
    },
    send: async (wire) => {
      ledger.landed.push(spendIfFlipped(wire));
      return "1111111111111111111111111111111111111111111111111111111111111111" as Signature;
    },
  };
  return ledger;
}

async function attempt(wire: string, ledger: FlipLedger, relayer: KeyPairSigner) {
  try {
    return await relayTransaction(wire, { rpc: ledger, relayer, policy }, { attack: true });
  } catch (e) {
    return e;
  }
}

function assertRefused(outcome: unknown, code: RelayErrorCode, ledger: FlipLedger): void {
  assert.ok(outcome instanceof RelayRejection, `expected a RelayRejection, got ${JSON.stringify(outcome, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v))}`);
  assert.equal(outcome.code, code, outcome.message);
  assert.deepEqual(ledger.landed, [], "nothing was sent");
}

function assertWithinCap(ledger: FlipLedger): void {
  for (const spend of ledger.landed) {
    assert.ok(
      spend <= MAX_RELAYER_LAMPORTS_PER_TX,
      `the relayer spent ${spend} lamports in one transaction; the limit is ${MAX_RELAYER_LAMPORTS_PER_TX}`,
    );
  }
}

async function initClusterIx(operator: KeyPairSigner, relayer: Address, mint: Address) {
  return getInitClusterInstruction({
    operator,
    payer: createNoopSigner(relayer),
    cluster: await key(),
    mint,
    clusterId: 1n,
    eligibilityDelayS: 1n,
    minWindowS: 1n,
  });
}

async function claimIx(relayer: Address) {
  const owner = await key();
  const mint = await key();
  const [ata] = await deriveAta(owner, mint);
  return getClaimInstruction({
    destination: ata,
    member: await key(),
    payoutOwner: owner,
    cluster: await key(),
    round: await key(),
    memberRound: await key(),
    vault: await key(),
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    payer: createNoopSigner(relayer),
    systemProgram: SYSTEM_PROGRAM,
  });
}

test("M-1 PoC: an abort that fails before the deadline cannot carry eight init_cluster past the lamport cap", async () => {
  const relayer = await generateKeyPairSigner();
  const attacker = await generateKeyPairSigner();
  const mint = await key();
  const abort = getAbortRoundInstruction({ caller: attacker, cluster: await key(), round: await key() });
  const inits = await Promise.all(Array.from({ length: 8 }, () => initClusterIx(attacker, relayer.address, mint)));
  const wire = await wireOf(relayer.address, [abort, ...inits], [attacker]);
  // If it landed after settle_deadline, the relayer would pay 8 cluster rents plus the fee.
  assert.ok(spendIfFlipped(wire) > MAX_RELAYER_LAMPORTS_PER_TX);

  const ledger = flipLedger(0, DEADLINE_NOT_REACHED);
  const outcome = await attempt(wire, ledger, relayer);
  assertWithinCap(ledger);
  // init_cluster is a server instruction, refused in every mode before the attack rule.
  assertRefused(outcome, "SERVER_INSTRUCTION", ledger);
  assert.equal(ledger.simulated, 0, "refused before simulation");
});

test("attack mode refuses a transaction with more than one non-ComputeBudget instruction", async () => {
  const relayer = await generateKeyPairSigner();
  const attacker = await generateKeyPairSigner();
  const [cluster, round] = [await key(), await key()];
  const abort = () => getAbortRoundInstruction({ caller: attacker, cluster, round });
  const cases: { name: string; ixs: Instruction[]; failing: number }[] = [
    { name: "two aborts, the first failing", ixs: [abort(), getAbortRoundInstruction({ caller: attacker, cluster: await key(), round: await key() })], failing: 0 },
    { name: "abort + claim, the claim failing", ixs: [abort(), await claimIx(relayer.address)], failing: 1 },
    { name: "claim + claim", ixs: [await claimIx(relayer.address), await claimIx(relayer.address)], failing: 0 },
  ];
  for (const c of cases) {
    const ledger = flipLedger(c.failing, DEADLINE_NOT_REACHED);
    const signers = c.ixs.some((ix) => ix.programAddress === UNKNOT_PROGRAM_ADDRESS && unknotInstructionName(ix.data ?? new Uint8Array()) === "AbortRound") ? [attacker] : [];
    const outcome = await attempt(await wireOf(relayer.address, c.ixs, signers), ledger, relayer);
    assertRefused(outcome, "ATTACK_NOT_RECORDABLE", ledger);
    assert.equal(ledger.simulated, 0, c.name);
  }
});

test("attack mode refuses init_cluster, open_round and settle_round, even alone (server instructions)", async () => {
  const relayer = await generateKeyPairSigner();
  const operator = await generateKeyPairSigner();
  const mint = await key();
  const openRound = getOpenRoundInstruction({
    operator,
    payer: createNoopSigner(relayer.address),
    cluster: await key(),
    round: await key(),
    mint,
    vault: await key(),
    solver: await key(),
    fundingWindowS: 1n,
    settleWindowS: 1n,
  });
  const settle = getSettleRoundInstruction({ solver: operator, cluster: await key(), round: await key(), legs: [] });
  const budget: Instruction = { programAddress: COMPUTE_BUDGET_PROGRAM, data: new Uint8Array([2, 0x40, 0x0d, 0x03, 0x00]) };
  for (const [name, ixs, failing] of [
    ["init_cluster", [await initClusterIx(operator, relayer.address, mint)], 0],
    ["open_round", [openRound], 0],
    ["settle_round", [settle], 0],
    ["settle_round after a compute budget", [budget, settle], 1],
  ] as const) {
    const ledger = flipLedger(failing, WRONG_PHASE);
    const outcome = await attempt(await wireOf(relayer.address, [...ixs], [operator]), ledger, relayer);
    assertRefused(outcome, "SERVER_INSTRUCTION", ledger);
    assert.equal(ledger.simulated, 0, name);
  }
});

test("attack mode still records one failing instruction (plus ComputeBudget), and a flip stays within the cap", async () => {
  const relayer = await generateKeyPairSigner();
  const attacker = await generateKeyPairSigner();
  const budget: Instruction = { programAddress: COMPUTE_BUDGET_PROGRAM, data: new Uint8Array([2, 0x40, 0x0d, 0x03, 0x00]) };

  // Early abort by a non-operator: DeadlineNotReached, recorded for the fee.
  const abort = getAbortRoundInstruction({ caller: attacker, cluster: await key(), round: await key() });
  const abortLedger = flipLedger(1, DEADLINE_NOT_REACHED);
  const recorded = await relayTransaction(
    await wireOf(relayer.address, [budget, abort], [attacker]),
    { rpc: abortLedger, relayer, policy },
    { attack: true },
  );
  assert.deepEqual(recorded.recordedFailure, { instruction: 1, code: DEADLINE_NOT_REACHED, name: "DeadlineNotReached" });
  assert.equal(abortLedger.landed.length, 1);
  assertWithinCap(abortLedger);

  // A claim sent before its round settles (WrongPhase) may succeed on chain; that is one ATA rent.
  const claimLedger = flipLedger(0, WRONG_PHASE);
  const claim = await relayTransaction(
    await wireOf(relayer.address, [await claimIx(relayer.address)], []),
    { rpc: claimLedger, relayer, policy },
    { attack: true },
  );
  assert.equal(claim.recordedFailure?.name, "WrongPhase");
  assertWithinCap(claimLedger);

  // The failure must be reported for that instruction, not for the ComputeBudget one.
  const misattributed = flipLedger(0, DEADLINE_NOT_REACHED);
  const outcome = await attempt(await wireOf(relayer.address, [budget, abort], [attacker]), misattributed, relayer);
  assertRefused(outcome, "ATTACK_NOT_RECORDABLE", misattributed);
});
