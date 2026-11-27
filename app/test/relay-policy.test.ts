// Relayer policy (plan 6a): one test per rule, on real transactions built with
// the Codama client. The RPC is faked; the e2e test runs the same pipeline
// against a local validator.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AccountRole,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import { getTransferInstruction } from "@solana-program/token";
import {
  buildRelayTransaction,
  getSettleRoundInstructionFromArgs,
  relayerPlaceholder,
  UNKNOT_PROGRAM_ADDRESS,
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
} from "@unknot/client";
import { relayTransaction, RELAYER_MIN_BALANCE } from "../app/api/_lib/relay.ts";
import { clientRelayPolicy, clusterOfTransaction } from "../app/api/_lib/relay-config.ts";
import {
  decodeTransaction,
  MAX_COMPUTE_UNIT_LIMIT,
  MAX_COMPUTE_UNIT_PRICE,
  RelayRejection,
  type SimulatedInnerInstruction,
  type SimulationOutcome,
} from "../app/api/_lib/relay-policy.ts";
import { computeBudgetInstructions } from "../app/api/_lib/server-tx.ts";
import { rateLimit, resetRateLimits } from "../app/api/_lib/rate-limit.ts";
import {
  claimInstruction,
  createInvoiceInstruction,
  decodeWire,
  fakeBlockhash,
  fakeRpc,
  key,
  SOL,
  SYSTEM_PROGRAM,
} from "./helpers.ts";

const policy = clientRelayPolicy();
const base58 = getBase58Decoder();

async function setup() {
  const relayer = await generateKeyPairSigner();
  const member = await generateKeyPairSigner();
  return { relayer, member };
}

async function tx(relayer: Address, instructions: Instruction[], signers: KeyPairSigner[] = []) {
  return buildRelayTransaction({ relayer, blockhash: await fakeBlockhash(), instructions, signers });
}

async function rejects(
  promise: Promise<unknown>,
  code: string,
  message?: RegExp,
): Promise<void> {
  await assert.rejects(promise, (e: unknown) => {
    assert.ok(e instanceof RelayRejection, `expected RelayRejection, got ${String(e)}`);
    assert.equal(e.code, code, e.message);
    if (message) assert.match(e.message, message);
    return true;
  });
}

function relay(relayer: KeyPairSigner, transaction: string, rpc = fakeRpc(), attack = false) {
  return relayTransaction({ transaction, attack }, { rpc, relayer, policy });
}

// ---- accepted ------------------------------------------------------------------

test("accepts a claim with the relayer as payer, signs last over the same bytes, sends once", async () => {
  const { relayer } = await setup();
  const wire = await tx(relayer.address, [await claimInstruction(relayer.address)]);
  const before = decodeWire(wire);
  assert.equal(before.signatures[relayer.address], null, "the relayer has not signed yet");

  const rpc = fakeRpc();
  const result = await relay(relayer, wire, rpc);
  assert.equal(rpc.sent.length, 1);
  assert.equal(rpc.sent[0]!.skipPreflight, false);
  const after = decodeWire(rpc.sent[0]!.wire);
  assert.deepEqual(after.messageBytes, before.messageBytes, "the relayer signs exactly the checked message");
  assert.ok(after.signatures[relayer.address], "the relayer signed");
  assert.equal(result.relayerSpend, 5_000n, "one signature, no priority fee");
});

test("accepts member-signed create_invoice with a compute budget inside the caps", async () => {
  const { relayer, member } = await setup();
  const wire = await tx(
    relayer.address,
    [
      ...computeBudgetInstructions(MAX_COMPUTE_UNIT_LIMIT, MAX_COMPUTE_UNIT_PRICE),
      await createInvoiceInstruction(relayer.address, member),
    ],
    [member],
  );
  const result = await relay(relayer, wire);
  // 2 signatures + ceil(100,000 µlamports × 200,000 CU / 10^6).
  assert.equal(result.relayerSpend, 2n * 5_000n + 20_000n);
});

// ---- static rules ----------------------------------------------------------------

test("fee payer must be the relayer", async () => {
  const { relayer, member } = await setup();
  const wire = await tx(member.address, [await claimInstruction(relayer.address)], [member]);
  await rejects(relay(relayer, wire), "FEE_PAYER_NOT_RELAYER");
});

test("every member signature must be present: the relayer signs last", async () => {
  const { relayer, member } = await setup();
  const wire = await tx(relayer.address, [await createInvoiceInstruction(relayer.address, member)], []);
  await rejects(relay(relayer, wire), "MISSING_SIGNATURE");
});

test("the relayer may only be an unknot instruction's `payer`", async () => {
  const { relayer, member } = await setup();
  // As claim's destination.
  let wire = await tx(relayer.address, [await claimInstruction(relayer.address, { destination: relayer.address })]);
  await rejects(relay(relayer, wire), "FEE_PAYER_NOT_ALLOWED_HERE", /"destination"/);
  // As create_invoice's seller ops key (a signer position).
  wire = await tx(relayer.address, [await createInvoiceInstruction(relayer.address, relayerPlaceholder(relayer.address) as KeyPairSigner)]);
  await rejects(relay(relayer, wire), "FEE_PAYER_NOT_ALLOWED_HERE", /"sellerOps"/);
  // As a remaining account of settle_round.
  const settle = getSettleRoundInstructionFromArgs(
    { solver: member, cluster: await key(), round: await key() },
    { memberRounds: [relayer.address], invoices: [], legs: [] },
  );
  wire = await tx(relayer.address, [settle], [member]);
  await rejects(relay(relayer, wire), "FEE_PAYER_NOT_ALLOWED_HERE", /remaining account/);
});

test("the relayer never appears in a token instruction; other programs are not allowed", async () => {
  const { relayer, member } = await setup();
  const transfer = getTransferInstruction({
    source: await key(),
    destination: await key(),
    authority: relayerPlaceholder(relayer.address),
    amount: 1n,
  });
  await rejects(relay(relayer, await tx(relayer.address, [transfer])), "FEE_PAYER_IN_TOKEN_INSTRUCTION");

  const drain = getTransferSolInstruction({ source: relayerPlaceholder(relayer.address), destination: member.address, amount: SOL });
  await rejects(relay(relayer, await tx(relayer.address, [drain])), "FEE_PAYER_NOT_ALLOWED_HERE");

  const memberTransfer = getTransferSolInstruction({ source: member, destination: await key(), amount: 1n });
  await rejects(relay(relayer, await tx(relayer.address, [memberTransfer], [member])), "PROGRAM_NOT_ALLOWED");

  // Associated Token program at top level (plan 6a-2: only unknot and ComputeBudget).
  const ataCreate: Instruction = {
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    accounts: [
      { address: member.address, role: AccountRole.WRITABLE_SIGNER },
      { address: await key(), role: AccountRole.WRITABLE },
      { address: await key(), role: AccountRole.READONLY },
      { address: await key(), role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
    ],
    data: new Uint8Array([1]),
  };
  await rejects(relay(relayer, await tx(relayer.address, [ataCreate], [member])), "PROGRAM_NOT_ALLOWED");
});

test("unknown unknot instructions are rejected", async () => {
  const { relayer } = await setup();
  const unknown: Instruction = {
    programAddress: UNKNOT_PROGRAM_ADDRESS,
    accounts: [{ address: relayer.address, role: AccountRole.WRITABLE_SIGNER }],
    data: new Uint8Array(8),
  };
  await rejects(relay(relayer, await tx(relayer.address, [unknown])), "UNKNOWN_INSTRUCTION");
});

test("compute unit limit and price caps", async () => {
  const { relayer } = await setup();
  const claim = await claimInstruction(relayer.address);
  await rejects(
    relay(relayer, await tx(relayer.address, [...computeBudgetInstructions(MAX_COMPUTE_UNIT_LIMIT + 1, 0n), claim])),
    "COMPUTE_BUDGET_NOT_ALLOWED",
    /limit/,
  );
  await rejects(
    relay(relayer, await tx(relayer.address, [...computeBudgetInstructions(100_000, MAX_COMPUTE_UNIT_PRICE + 1n), claim])),
    "COMPUTE_BUDGET_NOT_ALLOWED",
    /price/,
  );
});

test("address lookup tables are rejected", async () => {
  const { relayer } = await setup();
  const claim = await claimInstruction(relayer.address);
  const table = await key();
  const lookedUp = (claim.accounts ?? []).find((a) => a.role === AccountRole.WRITABLE)!.address;
  const blockhash = await fakeBlockhash();
  const message = compressTransactionMessageUsingAddressLookupTables(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(relayer.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions([claim], m),
    ),
    { [table]: [lookedUp] },
  );
  const wire = getBase64EncodedWireTransaction(await partiallySignTransaction([], compileTransaction(message)));
  assert.ok(decodeWire(wire), "the compressed transaction decodes");
  await rejects(relay(relayer, wire), "LOOKUP_TABLES_NOT_ALLOWED");
});

test("malformed input is rejected before any RPC call", async () => {
  const { relayer } = await setup();
  const rpc = fakeRpc();
  await rejects(relay(relayer, "not base64!", rpc), "MALFORMED_TRANSACTION");
  await rejects(relay(relayer, "", rpc), "MALFORMED_TRANSACTION");
  assert.equal(rpc.sent.length, 0);
});

// ---- simulation rules ------------------------------------------------------------

async function claimWithSim(sim: Partial<SimulationOutcome>, balance?: bigint) {
  const { relayer } = await setup();
  const wire = await tx(relayer.address, [await claimInstruction(relayer.address)]);
  const keys = decodeTransaction(wire).message.staticAccounts;
  const idx = (a: Address) => {
    const i = keys.indexOf(a);
    assert.ok(i >= 0, `${a} is in the transaction`);
    return i;
  };
  return { relayer, wire, idx, rpc: fakeRpc({ sim, balance }) };
}

const createAccountData = base58.decode(new Uint8Array([0, 0, 0, 0, ...new Array(48).fill(0)]));
const transferData = base58.decode(new Uint8Array([2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]));

test("inner instructions: the relayer may fund the payout ATA created by claim", async () => {
  const { relayer, wire, idx } = await claimWithSim({});
  const ata = idx(ASSOCIATED_TOKEN_PROGRAM_ADDRESS);
  const system = idx(SYSTEM_PROGRAM);
  const inner: SimulatedInnerInstruction[] = [
    { programIdIndex: ata, accounts: [0, 1, 3, 8], data: base58.decode(new Uint8Array([1])), stackHeight: 2 },
    { programIdIndex: system, accounts: [0, 1], data: createAccountData, stackHeight: 3 },
  ];
  const rpc = fakeRpc({ sim: { innerInstructions: [{ index: 0, instructions: inner }], relayerLamportsAfter: 10n * SOL - 2_039_280n } });
  const result = await relay(relayer, wire, rpc);
  assert.equal(result.relayerSpend, 2_039_280n + 5_000n);
});

test("inner instructions: no transfer out of the relayer, no token instruction with the relayer", async () => {
  const { relayer, wire, idx } = await claimWithSim({});
  const system = idx(SYSTEM_PROGRAM);
  const token = idx(TOKEN_PROGRAM_ADDRESS);
  const transferByUnknot = [{ programIdIndex: system, accounts: [0, 1], data: transferData, stackHeight: 2 }];
  await rejects(
    relay(relayer, wire, fakeRpc({ sim: { innerInstructions: [{ index: 0, instructions: transferByUnknot }] } })),
    "FEE_PAYER_NOT_ALLOWED_HERE",
  );
  const tokenIx = [{ programIdIndex: token, accounts: [1, 0, 2], data: base58.decode(new Uint8Array([12])), stackHeight: 2 }];
  await rejects(
    relay(relayer, wire, fakeRpc({ sim: { innerInstructions: [{ index: 0, instructions: tokenIx }] } })),
    "FEE_PAYER_IN_TOKEN_INSTRUCTION",
  );
  // CreateAccount funded by the relayer but called by a program other than unknot / ATA.
  const byToken = [
    { programIdIndex: token, accounts: [1], data: base58.decode(new Uint8Array([1])), stackHeight: 2 },
    { programIdIndex: system, accounts: [0, 1], data: createAccountData, stackHeight: 3 },
  ];
  await rejects(
    relay(relayer, wire, fakeRpc({ sim: { innerInstructions: [{ index: 0, instructions: byToken }] } })),
    "FEE_PAYER_NOT_ALLOWED_HERE",
  );
});

test("at most 0.01 SOL leaves the relayer per transaction (fee included)", async () => {
  const { relayer, wire } = await claimWithSim({});
  const limit = 10_000_000n;
  const ok = fakeRpc({ sim: { relayerLamportsAfter: 10n * SOL - (limit - 5_000n) } });
  await relay(relayer, wire, ok);
  const over = fakeRpc({ sim: { relayerLamportsAfter: 10n * SOL - (limit - 5_000n) - 1n } });
  await rejects(relay(relayer, wire, over), "LAMPORT_LIMIT_EXCEEDED");
  assert.equal(over.sent.length, 0);
});

test("a failing simulation is rejected and nothing is sent", async () => {
  const { relayer, wire } = await claimWithSim({});
  const rpc = fakeRpc({ sim: { err: { InstructionError: [0, { Custom: 6026 }] }, logs: ["Error Code: WrongPayoutAccount."] } });
  await rejects(relay(relayer, wire, rpc), "SIMULATION_FAILED");
  assert.equal(rpc.sent.length, 0);
});

test("below 0.5 SOL the relayer is read-only", async () => {
  const { relayer, wire } = await claimWithSim({});
  const rpc = fakeRpc({ balance: RELAYER_MIN_BALANCE - 1n });
  await rejects(relay(relayer, wire, rpc), "RELAYER_LOW_BALANCE");
  assert.equal(rpc.sent.length, 0);
});

// ---- attack panel (rule 6a-5) ------------------------------------------------------

test("attack: an unknot error is recorded on chain with skipPreflight", async () => {
  const { relayer, wire } = await claimWithSim({});
  const rpc = fakeRpc({ sim: { err: { InstructionError: [0, { Custom: 6026n }] } } });
  const result = await relay(relayer, wire, rpc, true);
  assert.deepEqual(result.recordedFailure, { instruction: 0, code: 6026, name: "WrongPayoutAccount" });
  assert.equal(rpc.sent.length, 1);
  assert.equal(rpc.sent[0]!.skipPreflight, true);
  assert.equal(result.relayerSpend, 5_000n, "a failed transaction costs the relayer only the fee");
});

test("attack: System error 0 counts only inside create_invoice (duplicate invoice number)", async () => {
  const { relayer, member } = await setup();
  const create = await tx(relayer.address, [await createInvoiceInstruction(relayer.address, member)], [member]);
  const dup = { err: { InstructionError: [0, { Custom: 0 }] } };
  const result = await relay(relayer, create, fakeRpc({ sim: dup }), true);
  assert.equal(result.recordedFailure?.name, "DuplicateInvoice");

  const claim = await tx(relayer.address, [await claimInstruction(relayer.address)]);
  await rejects(relay(relayer, claim, fakeRpc({ sim: dup }), true), "ATTACK_NOT_RECORDABLE");
});

test("attack: other failures are not recorded, and the static rules still apply", async () => {
  const { relayer, wire } = await claimWithSim({});
  for (const err of [
    { InstructionError: [0, { Custom: 2006 }] }, // Anchor ConstraintSeeds, not an unknot error
    { InstructionError: [0, "InvalidAccountData"] },
    "AccountNotFound",
  ]) {
    const rpc = fakeRpc({ sim: { err } });
    await rejects(relay(relayer, wire, rpc, true), "ATTACK_NOT_RECORDABLE");
    assert.equal(rpc.sent.length, 0);
  }
  // An unknot error code reported for the ComputeBudget instruction does not count either.
  const withBudget = await tx(relayer.address, [...computeBudgetInstructions(100_000, 0n), await claimInstruction(relayer.address)]);
  await rejects(
    relay(relayer, withBudget, fakeRpc({ sim: { err: { InstructionError: [0, { Custom: 6026 }] } } }), true),
    "ATTACK_NOT_RECORDABLE",
  );
  // attack: true does not let the relayer appear outside `payer`.
  const abuse = await tx(relayer.address, [await claimInstruction(relayer.address, { destination: relayer.address })]);
  await rejects(
    relay(relayer, abuse, fakeRpc({ sim: { err: { InstructionError: [0, { Custom: 6026 }] } } }), true),
    "FEE_PAYER_NOT_ALLOWED_HERE",
  );
});

// ---- route helpers ---------------------------------------------------------------------

test("rate limit counts per key and window; the cluster key is read from the IDL position", async () => {
  resetRateLimits();
  assert.ok(rateLimit("k", 2, 1_000, 0).ok);
  assert.ok(rateLimit("k", 2, 1_000, 10).ok);
  const third = rateLimit("k", 2, 1_000, 20);
  assert.equal(third.ok, false);
  assert.equal(third.retryAfterS, 1);
  assert.ok(rateLimit("k", 2, 1_000, 1_000).ok, "a new window starts");
  assert.ok(rateLimit("other", 2, 1_000, 20).ok);

  const { relayer } = await setup();
  const claim = await claimInstruction(relayer.address);
  const cluster = claim.accounts[3]!.address;
  const decoded = decodeTransaction(await tx(relayer.address, [claim]));
  assert.equal(clusterOfTransaction(decoded, policy), cluster);
});

// ---- simulation output as the validator returns it (jsonParsed inner instructions) ----

test("parsed inner instructions are checked like compiled ones", async () => {
  const { normalizeInnerInstruction } = await import("../app/api/_lib/relay.ts");
  const { checkSimulation, checkTransactionStatic } = await import("../app/api/_lib/relay-policy.ts");
  const { relayer } = await setup();
  const wire = await tx(relayer.address, [await claimInstruction(relayer.address)]);
  const decoded = decodeTransaction(wire);
  const keys = decoded.message.staticAccounts;
  const full = { ...policy, relayer: relayer.address };
  const st = checkTransactionStatic(decoded, full);
  const [, , owner, , , , , mint] = (await claimInstruction(relayer.address)).accounts.map((a) => a.address);
  const ataIx = keys[1]!; // a writable account of the transaction stands in for the payout ATA
  const check = (instructions: unknown[]) =>
    checkSimulation(
      decoded,
      st,
      10n * SOL,
      {
        err: null,
        logs: [],
        relayerLamportsAfter: 10n * SOL - 2_044_280n,
        innerInstructions: [{ index: 0, instructions: instructions.map((i) => normalizeInnerInstruction(i, keys)) }],
      },
      full,
    );

  // What claim really produces: ATA createIdempotent by unknot, then System createAccount by the ATA program.
  const legit = [
    {
      program: "spl-associated-token-account",
      programId: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
      parsed: {
        type: "createIdempotent",
        info: { source: relayer.address, account: ataIx, wallet: owner, mint, systemProgram: SYSTEM_PROGRAM, tokenProgram: TOKEN_PROGRAM_ADDRESS },
      },
      stackHeight: 2,
    },
    {
      program: "system",
      programId: SYSTEM_PROGRAM,
      parsed: { type: "createAccount", info: { source: relayer.address, newAccount: ataIx, lamports: 2_039_280, space: 165, owner: TOKEN_PROGRAM_ADDRESS } },
      stackHeight: 3,
    },
    { programId: TOKEN_PROGRAM_ADDRESS, program: "spl-token", parsed: { type: "initializeAccount3", info: { account: ataIx, mint, owner } }, stackHeight: 3 },
  ];
  assert.equal(check(legit).relayerSpend, 2_044_280n + 5_000n, "rent of the ATA plus the fee");

  const reject = (instructions: unknown[], code: string) =>
    assert.throws(() => check(instructions), (e: unknown) => e instanceof RelayRejection && e.code === code);
  // A System transfer out of the relayer, parsed, called by unknot.
  reject(
    [{ program: "system", programId: SYSTEM_PROGRAM, parsed: { type: "transfer", info: { source: relayer.address, destination: owner, lamports: 1 } }, stackHeight: 2 }],
    "FEE_PAYER_NOT_ALLOWED_HERE",
  );
  // Any other parsed System instruction naming the relayer (unknown to the policy).
  reject(
    [{ program: "system", programId: SYSTEM_PROGRAM, parsed: { type: "assign", info: { account: relayer.address, owner: UNKNOT_PROGRAM_ADDRESS } }, stackHeight: 2 }],
    "FEE_PAYER_NOT_ALLOWED_HERE",
  );
  // A parsed token transfer with the relayer as authority.
  reject(
    [{ program: "spl-token", programId: TOKEN_PROGRAM_ADDRESS, parsed: { type: "transfer", info: { source: ataIx, destination: owner, authority: relayer.address, amount: "1" } }, stackHeight: 2 }],
    "FEE_PAYER_IN_TOKEN_INSTRUCTION",
  );
  // A partially decoded instruction (program unknown to the parser) with the relayer.
  reject(
    [{ programId: UNKNOT_PROGRAM_ADDRESS, accounts: [relayer.address], data: "", stackHeight: 2 }],
    "FEE_PAYER_NOT_ALLOWED_HERE",
  );
});

test(".env.example lists exactly the variables the server reads", async () => {
  const { readFileSync } = await import("node:fs");
  const { ENV } = await import("../app/api/_lib/server-env.ts");
  const example = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  const names = [...example.matchAll(/^([A-Z0-9_]+)=/gm)].map((m) => m[1]).sort();
  assert.deepEqual(names, Object.values(ENV).sort());
  for (const line of example.split("\n").filter((l) => /^UNKNOT_.*_KEYPAIR=/.test(l))) {
    assert.match(line, /=$/, "no key material in the example");
  }
});
