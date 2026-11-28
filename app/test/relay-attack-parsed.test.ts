// Two relayer rules the base suite (relay.test.ts) does not cover:
//  - the attack panel's rule 6a-5: with attack: true, a failure with an unknot
//    error is recorded on chain (skipPreflight); nothing else is;
//  - simulation output as the validator really returns it: inner instructions
//    in jsonParsed form (normalizeInnerInstruction in kit-rpc.ts).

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
  getClaimInstruction,
  getCreateInvoiceInstruction,
  getDepositBudgetInstruction,
  unknotErrorName,
  unknotInstructionAccountNames,
  unknotInstructionName,
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
  UNKNOT_PROGRAM_ADDRESS,
} from "@unknot/client";
import { normalizeInnerInstruction } from "../app/api/_lib/kit-rpc.ts";
import { relayTransaction, type RelayRpc } from "../app/api/_lib/relay.ts";
import {
  checkSimulation,
  checkTransactionStatic,
  COMPUTE_BUDGET_PROGRAM,
  decodeTransaction,
  RelayRejection,
  SYSTEM_PROGRAM,
  type RelayErrorCode,
  type SimulationOutcome,
} from "../app/api/_lib/relay-policy.ts";

const SOL = 1_000_000_000n;
const policy = {
  unknotProgram: UNKNOT_PROGRAM_ADDRESS,
  unknotAccountNames: unknotInstructionAccountNames,
  unknotInstructionName,
  unknotErrorName,
};
const key = async (): Promise<Address> => (await generateKeyPairSigner()).address;

async function wireOf(relayer: Address, instructions: Instruction[], signers: KeyPairSigner[] = []): Promise<string> {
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

async function claimIx(relayer: Address, destination?: Address) {
  const owner = await key();
  const mint = await key();
  const [ata] = await deriveAta(owner, mint);
  return {
    owner,
    mint,
    ata,
    ix: getClaimInstruction({
      destination: destination ?? ata,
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
    }),
  };
}

async function createInvoiceIx(relayer: Address, sellerOps: KeyPairSigner) {
  return getCreateInvoiceInstruction({
    sellerOps,
    payer: createNoopSigner(relayer),
    cluster: await key(),
    seller: await key(),
    debtor: await key(),
    invoice: await key(),
    invKey: new Uint8Array(32),
    amount: 1_000_000_000n,
    dueTs: 0n,
    ublHash: new Uint8Array(32),
  });
}

interface FakeRpc extends RelayRpc {
  sent: { wire: string; skipPreflight: boolean }[];
}

function fakeRpc(sim: Partial<SimulationOutcome>): FakeRpc {
  const sent: FakeRpc["sent"] = [];
  return {
    sent,
    getBalance: async () => 10n * SOL,
    simulate: async () => ({ err: null, logs: [], innerInstructions: [], relayerLamportsAfter: 10n * SOL, ...sim }),
    send: async (wire, options) => {
      sent.push({ wire, skipPreflight: options?.skipPreflight ?? false });
      return "1111111111111111111111111111111111111111111111111111111111111111" as Signature;
    },
  };
}

async function rejects(promise: Promise<unknown>, code: RelayErrorCode): Promise<void> {
  await assert.rejects(promise, (e: unknown) => {
    assert.ok(e instanceof RelayRejection, `expected RelayRejection, got ${String(e)}`);
    assert.equal(e.code, code, e.message);
    return true;
  });
}

const wrongPayout = { err: { InstructionError: [0, { Custom: 6026n }] } };

// ---- rule 6a-5 ------------------------------------------------------------------

test("attack: an unknot error is recorded on chain with skipPreflight, for the fee alone", async () => {
  const relayer = await generateKeyPairSigner();
  const wire = await wireOf(relayer.address, [(await claimIx(relayer.address)).ix]);
  const rpc = fakeRpc(wrongPayout);
  const result = await relayTransaction(wire, { rpc, relayer, policy }, { attack: true });
  assert.deepEqual(result.recordedFailure, { instruction: 0, code: 6026, name: "WrongPayoutAccount" });
  assert.equal(result.relayerSpend, 5_000n);
  assert.deepEqual(rpc.sent.map((s) => s.skipPreflight), [true]);

  // Without the flag the same failure is refused and nothing is sent.
  const plain = fakeRpc(wrongPayout);
  await rejects(relayTransaction(wire, { rpc: plain, relayer, policy }), "SIMULATION_FAILED");
  assert.equal(plain.sent.length, 0);
});

test("attack: System error 0 counts only inside create_invoice (duplicate invoice number)", async () => {
  const relayer = await generateKeyPairSigner();
  const seller = await generateKeyPairSigner();
  const duplicate = { err: { InstructionError: [0, { Custom: 0 }] } };
  const create = await wireOf(relayer.address, [await createInvoiceIx(relayer.address, seller)], [seller]);
  const result = await relayTransaction(create, { rpc: fakeRpc(duplicate), relayer, policy }, { attack: true });
  assert.equal(result.recordedFailure?.name, "DuplicateInvoice");

  const claim = await wireOf(relayer.address, [(await claimIx(relayer.address)).ix]);
  await rejects(relayTransaction(claim, { rpc: fakeRpc(duplicate), relayer, policy }, { attack: true }), "ATTACK_NOT_RECORDABLE");
});

test("attack: other failures are not recorded, and the static rules still apply", async () => {
  const relayer = await generateKeyPairSigner();
  const wire = await wireOf(relayer.address, [(await claimIx(relayer.address)).ix]);
  for (const err of [
    { InstructionError: [0, { Custom: 2006 }] }, // Anchor's ConstraintSeeds, not an unknot error
    { InstructionError: [0, "InvalidAccountData"] },
    "AccountNotFound",
  ]) {
    const rpc = fakeRpc({ err });
    await rejects(relayTransaction(wire, { rpc, relayer, policy }, { attack: true }), "ATTACK_NOT_RECORDABLE");
    assert.equal(rpc.sent.length, 0);
  }
  // An unknot code reported for a ComputeBudget instruction does not count.
  const budget: Instruction = { programAddress: COMPUTE_BUDGET_PROGRAM, data: new Uint8Array([2, 0xa0, 0x86, 0x01, 0x00]) };
  const withBudget = await wireOf(relayer.address, [budget, (await claimIx(relayer.address)).ix]);
  await rejects(relayTransaction(withBudget, { rpc: fakeRpc(wrongPayout), relayer, policy }, { attack: true }), "ATTACK_NOT_RECORDABLE");
  // attack: true does not let the relayer appear outside `payer`.
  const abuse = await wireOf(relayer.address, [(await claimIx(relayer.address, relayer.address)).ix]);
  await rejects(relayTransaction(abuse, { rpc: fakeRpc(wrongPayout), relayer, policy }, { attack: true }), "FEE_PAYER_NOT_ALLOWED_HERE");
  // Without the error names (an old caller), nothing is recordable.
  const bare = { unknotProgram: UNKNOT_PROGRAM_ADDRESS, unknotAccountNames: unknotInstructionAccountNames, unknotInstructionName };
  await rejects(relayTransaction(wire, { rpc: fakeRpc(wrongPayout), relayer, policy: bare }, { attack: true }), "ATTACK_NOT_RECORDABLE");
});

// ---- jsonParsed inner instructions ------------------------------------------------

test("parsed inner instructions are checked like compiled ones", async () => {
  const relayer = await generateKeyPairSigner();
  const claim = await claimIx(relayer.address);
  const wire = await wireOf(relayer.address, [claim.ix]);
  const decoded = decodeTransaction(wire);
  const keys = decoded.message.staticAccounts;
  const full = { ...policy, relayer: relayer.address };
  const st = checkTransactionStatic(decoded, full);
  const check = (instructions: unknown[], spent = 2_039_280n) =>
    checkSimulation(
      decoded,
      st,
      10n * SOL,
      {
        err: null,
        logs: [],
        relayerLamportsAfter: 10n * SOL - spent,
        innerInstructions: [{ index: 0, instructions: instructions.map((i) => normalizeInnerInstruction(i, keys)) }],
      },
      full,
    );
  const reject = (instructions: unknown[], code: RelayErrorCode) =>
    assert.throws(() => check(instructions), (e: unknown) => e instanceof RelayRejection && e.code === code);

  // What claim really produces, in the shape a validator returns it.
  const legit = [
    {
      program: "spl-associated-token-account",
      programId: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
      parsed: {
        type: "createIdempotent",
        info: { source: relayer.address, account: claim.ata, wallet: claim.owner, mint: claim.mint, systemProgram: SYSTEM_PROGRAM, tokenProgram: TOKEN_PROGRAM_ADDRESS },
      },
      stackHeight: 2,
    },
    {
      program: "system",
      programId: SYSTEM_PROGRAM,
      parsed: { type: "createAccount", info: { source: relayer.address, newAccount: claim.ata, lamports: 2_039_280, space: 165, owner: TOKEN_PROGRAM_ADDRESS } },
      stackHeight: 3,
    },
    {
      program: "spl-token",
      programId: TOKEN_PROGRAM_ADDRESS,
      parsed: { type: "initializeImmutableOwner", info: { account: claim.ata } },
      stackHeight: 3,
    },
  ];
  assert.equal(check(legit).relayerSpend, 2_039_280n + 5_000n, "ATA rent plus the fee");

  // A System transfer out of the relayer, parsed, called by unknot.
  reject(
    [{ program: "system", programId: SYSTEM_PROGRAM, parsed: { type: "transfer", info: { source: relayer.address, destination: claim.owner, lamports: 1 } }, stackHeight: 2 }],
    "FEE_PAYER_NOT_ALLOWED_HERE",
  );
  // Any other parsed System instruction naming the relayer.
  reject(
    [{ program: "system", programId: SYSTEM_PROGRAM, parsed: { type: "assign", info: { account: relayer.address, owner: UNKNOT_PROGRAM_ADDRESS } }, stackHeight: 2 }],
    "FEE_PAYER_NOT_ALLOWED_HERE",
  );
  // A parsed token instruction with the relayer as authority.
  reject(
    [{ program: "spl-token", programId: TOKEN_PROGRAM_ADDRESS, parsed: { type: "transfer", info: { source: claim.ata, destination: claim.owner, authority: relayer.address, amount: "1" } }, stackHeight: 2 }],
    "FEE_PAYER_IN_TOKEN_INSTRUCTION",
  );
  // A partially decoded instruction (program unknown to the parser) naming the relayer.
  reject([{ programId: UNKNOT_PROGRAM_ADDRESS, accounts: [relayer.address], data: "", stackHeight: 2 }], "FEE_PAYER_NOT_ALLOWED_HERE");
  // Compiled form still works.
  const compiled = normalizeInnerInstruction({ programIdIndex: 3, accounts: [0, 1], data: "1", stackHeight: 2 }, keys);
  assert.deepEqual(compiled, { programIdIndex: 3, accounts: [0, 1], data: "1", stackHeight: 2 });
});

// Security review 1, H-1 (docs/review/security-review-1.md). MemberRound, Invoice and
// Member addresses are predictable, and anyone can send lamports to one before it is
// created. Anchor's init / init_if_needed then calls System CreateAccountAllowPrefund
// (SIMD-0312) with the payer as funding account. If the relayer refused that, one cheap
// transfer would lock the member out for good: browser keys hold no SOL.
test("parsed createAccountAllowPrefund: the relayer may fund the init of a prefunded PDA", async () => {
  const relayer = await generateKeyPairSigner();
  const ops = await generateKeyPairSigner();
  const memberRound = await key();
  const deposit = getDepositBudgetInstruction({
    ops,
    payer: createNoopSigner(relayer.address),
    round: await key(),
    cluster: await key(),
    member: await key(),
    memberRound,
    vault: await key(),
    mint: await key(),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    systemProgram: SYSTEM_PROGRAM,
    amount: 0n,
  });
  const decoded = decodeTransaction(await wireOf(relayer.address, [deposit], [ops]));
  const keys = decoded.message.staticAccounts;
  const full = { ...policy, relayer: relayer.address };
  const st = checkTransactionStatic(decoded, full);
  const check = (instructions: unknown[], spent: bigint) =>
    checkSimulation(
      decoded,
      st,
      10n * SOL,
      {
        err: null,
        logs: [],
        relayerLamportsAfter: 10n * SOL - spent,
        innerInstructions: [{ index: 0, instructions: instructions.map((i) => normalizeInnerInstruction(i, keys)) }],
      },
      full,
    );
  const reject = (instructions: unknown[]) =>
    assert.throws(
      () => check(instructions, 0n),
      (e: unknown) => e instanceof RelayRejection && e.code === "FEE_PAYER_NOT_ALLOWED_HERE",
    );
  // The shapes of agave transaction-status parse_system.rs (v4.1.2).
  const allowPrefund = (info: Record<string, unknown>, stackHeight = 2) => ({
    program: "system",
    programId: SYSTEM_PROGRAM,
    parsed: { type: "createAccountAllowPrefund", info },
    stackHeight,
  });
  // 98-byte MemberRound: rent 1,572,960 lamports; 890,880 were sent in advance.
  const topUp = { newAccount: memberRound, source: relayer.address, lamports: 682_080, space: 98, owner: UNKNOT_PROGRAM_ADDRESS };

  // Partly prefunded: the relayer tops the account up to rent exemption.
  assert.equal(check([allowPrefund(topUp)], 682_080n).relayerSpend, 682_080n + st.fee);
  // Fully prefunded: no lamports move, so there is no funding account.
  assert.equal(check([allowPrefund({ newAccount: memberRound, space: 98, owner: UNKNOT_PROGRAM_ADDRESS })], 0n).relayerSpend, st.fee);
  // Still refused: the relayer as the account being created ...
  reject([allowPrefund({ ...topUp, newAccount: relayer.address, source: memberRound })]);
  // ... and funding called by any program other than unknot or the ATA program.
  reject([{ programId: TOKEN_PROGRAM_ADDRESS, accounts: [memberRound], data: "", stackHeight: 2 }, allowPrefund(topUp, 3)]);
});
