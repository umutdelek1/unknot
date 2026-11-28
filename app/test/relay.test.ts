// Relayer policy (plan section 6a): offline, with a fake RPC standing in for simulate/send.

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import {
  AccountRole,
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getU32Encoder,
  getU64Encoder,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  verifySignature,
  type Address,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import {
  getClaimInstruction,
  getAddMemberInstruction,
  getAcceptInvoiceInstruction,
  getCreateInvoiceInstruction,
  getDepositBudgetInstruction,
  unknotInstructionAccountNames,
  unknotInstructionName,
  UNKNOT_PROGRAM_ADDRESS,
} from "@unknot/client";
import { relayTransaction, type RelayRpc } from "../app/api/_lib/relay.ts";
import {
  ATA_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  MAX_COMPUTE_UNIT_PRICE,
  RelayRejection,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  type RelayErrorCode,
  type SimulatedInnerInstruction,
  type SimulationOutcome,
} from "../app/api/_lib/relay-policy.ts";

const SOL = 1_000_000_000n;
const INVOICE_RENT = 2_296_800n; // Invoice account (202 bytes), plan section 1.2
const base58 = getBase58Decoder();

let relayer: KeyPairSigner;
let sellerOps: KeyPairSigner;
let addrs: Record<"cluster" | "seller" | "debtor" | "invoice" | "round" | "member" | "mr" | "vault" | "mint" | "src" | "dst", Address>;

beforeEach(async () => {
  relayer = await generateKeyPairSigner();
  sellerOps = await generateKeyPairSigner();
  const keys = await Promise.all(Array.from({ length: 11 }, () => generateKeyPairSigner()));
  const [cluster, seller, debtor, invoice, round, member, mr, vault, mint, src, dst] = keys.map((k) => k.address);
  addrs = { cluster: cluster!, seller: seller!, debtor: debtor!, invoice: invoice!, round: round!, member: member!, mr: mr!, vault: vault!, mint: mint!, src: src!, dst: dst! };
});

const payerSlot = () => createNoopSigner(relayer.address);

function createInvoiceIx(overrides: { invoice?: Address } = {}) {
  return getCreateInvoiceInstruction({
    sellerOps,
    payer: payerSlot(),
    cluster: addrs.cluster,
    seller: addrs.seller,
    debtor: addrs.debtor,
    invoice: overrides.invoice ?? addrs.invoice,
    invKey: new Uint8Array(32).fill(7),
    amount: 48_000_000_000n,
    dueTs: 1_792_281_600n,
    ublHash: new Uint8Array(32).fill(9),
  });
}

function depositIx(source?: Address) {
  return getDepositBudgetInstruction({
    ops: sellerOps,
    payer: payerSlot(),
    round: addrs.round,
    cluster: addrs.cluster,
    member: addrs.member,
    memberRound: addrs.mr,
    vault: addrs.vault,
    source,
    mint: addrs.mint,
    amount: 1_000_000n,
  });
}

/** Builds the transaction the browser would send: relayer as fee payer, member keys signed, relayer slot empty. */
async function browserTx(instructions: Instruction[], signers: KeyPairSigner[] = [sellerOps]): Promise<string> {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(relayer.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: addrs.dst as unknown as Blockhash, lastValidBlockHeight: 1000n }, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const tx = await partiallySignTransaction(signers.map((s) => s.keyPair), compileTransaction(message));
  return getBase64EncodedWireTransaction(tx);
}

function accountIndex(wire: string, address: Address): number {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const i = getCompiledTransactionMessageDecoder().decode(tx.messageBytes).staticAccounts.indexOf(address);
  assert.ok(i >= 0, `${address} not in transaction`);
  return i;
}

function systemCreateAccount(wire: string, newAccount: Address, lamports: bigint): SimulatedInnerInstruction {
  const data = new Uint8Array(52);
  data.set(getU32Encoder().encode(0), 0);
  data.set(getU64Encoder().encode(lamports), 4);
  data.set(getU64Encoder().encode(202n), 12);
  return {
    programIdIndex: accountIndex(wire, SYSTEM_PROGRAM),
    accounts: [0, accountIndex(wire, newAccount)],
    data: base58.decode(data),
    stackHeight: 2,
  };
}

class FakeRpc implements RelayRpc {
  balance = 3n * SOL;
  sent: string[] = [];
  simulated = 0;
  private outcome: (wire: string) => Omit<SimulationOutcome, "relayerLamportsAfter"> & { spend: bigint };
  constructor(outcome: (wire: string) => Omit<SimulationOutcome, "relayerLamportsAfter"> & { spend: bigint }) {
    this.outcome = outcome;
  }
  async getBalance(): Promise<bigint> {
    return this.balance;
  }
  async simulate(wire: string): Promise<SimulationOutcome> {
    this.simulated += 1;
    const { spend, ...rest } = this.outcome(wire);
    return { ...rest, relayerLamportsAfter: this.balance - spend };
  }
  async send(wire: string): Promise<Signature> {
    this.sent.push(wire);
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
    return base58.decode(tx.signatures[relayer.address]!) as Signature;
  }
}

/** Simulation of an honest create_invoice: unknot creates the Invoice account, funded by the relayer. */
const honestSim = (newAccount: () => Address) => (wire: string) => ({
  err: null,
  logs: [],
  innerInstructions: [{ index: 0, instructions: [systemCreateAccount(wire, newAccount(), INVOICE_RENT)] }],
  spend: INVOICE_RENT + 5_000n,
});

const deps = (rpc: RelayRpc) => ({
  rpc,
  relayer,
  policy: { unknotProgram: UNKNOT_PROGRAM_ADDRESS, unknotAccountNames: unknotInstructionAccountNames, unknotInstructionName },
});

async function expectRejection(promise: Promise<unknown>, code: RelayErrorCode, rpc?: FakeRpc): Promise<void> {
  await assert.rejects(promise, (e: unknown) => {
    assert.ok(e instanceof RelayRejection, `expected RelayRejection, got ${String(e)}`);
    assert.equal(e.code, code, e.message);
    return true;
  });
  if (rpc) assert.equal(rpc.sent.length, 0, "nothing was sent");
}

describe("relayer accepts", () => {
  test("a valid create_invoice: simulates, signs last, sends", async () => {
    const wire = await browserTx([createInvoiceIx()]);
    const rpc = new FakeRpc(honestSim(() => addrs.invoice));
    const result = await relayTransaction(wire, deps(rpc));

    assert.equal(rpc.simulated, 1);
    assert.equal(rpc.sent.length, 1);
    const sent = getTransactionDecoder().decode(getBase64Encoder().encode(rpc.sent[0]!));
    const original = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
    assert.deepEqual(sent.messageBytes, original.messageBytes, "the checked message is the one sent");
    assert.deepEqual(sent.signatures[sellerOps.address], original.signatures[sellerOps.address]);
    const relayerSig = sent.signatures[relayer.address];
    assert.ok(relayerSig && (await verifySignature(relayer.keyPair.publicKey, relayerSig, sent.messageBytes)));
    assert.equal(result.relayerSpend, INVOICE_RENT + 5_000n + 10_000n, "rent + simulated fee + counted fee (2 signatures)");
  });

  test("a compute budget at the caps (200,000 CU, MAX_COMPUTE_UNIT_PRICE)", async () => {
    const limit: Instruction = { programAddress: COMPUTE_BUDGET_PROGRAM, data: new Uint8Array([2, 0x40, 0x0d, 0x03, 0x00]) }; // 200_000
    const price = new Uint8Array(9);
    price[0] = 3;
    price.set(getU64Encoder().encode(MAX_COMPUTE_UNIT_PRICE), 1);
    const wire = await browserTx([limit, { programAddress: COMPUTE_BUDGET_PROGRAM, data: price }, createInvoiceIx()]);
    // create_invoice is instruction 2 here.
    const rpc = new FakeRpc((w) => ({ ...honestSim(() => addrs.invoice)(w), innerInstructions: [{ index: 2, instructions: [systemCreateAccount(w, addrs.invoice, INVOICE_RENT)] }] }));
    const result = await relayTransaction(wire, deps(rpc));
    assert.equal(rpc.sent.length, 1);
    // rent + simulated fee + counted fee: 2 signatures + 100,000 µlamports × 200,000 CU.
    assert.equal(result.relayerSpend, INVOICE_RENT + 5_000n + 10_000n + 20_000n);
  });
  test("claim: anyone sends it, the relayer funds the payout ATA through unknot's CPI", async () => {
    const claim = getClaimInstruction({
      destination: addrs.dst,
      member: addrs.member,
      payoutOwner: addrs.seller,
      cluster: addrs.cluster,
      round: addrs.round,
      memberRound: addrs.mr,
      vault: addrs.vault,
      mint: addrs.mint,
      payer: payerSlot(),
    });
    const wire = await browserTx([claim], []);
    const rpc = new FakeRpc((w) => {
      const i = (a: Address) => accountIndex(w, a);
      const createAccount = new Uint8Array(52);
      createAccount.set(getU64Encoder().encode(2_039_280n), 4);
      return {
        err: null,
        logs: [],
        innerInstructions: [
          {
            index: 0,
            instructions: [
              // unknot → ATA CreateIdempotent (relayer funds)
              { programIdIndex: i(ATA_PROGRAM), accounts: [0, i(addrs.dst), i(addrs.seller), i(addrs.mint), i(SYSTEM_PROGRAM), i(TOKEN_PROGRAM)], data: base58.decode(new Uint8Array([1])), stackHeight: 2 },
              // ATA → System CreateAccount (relayer funds)
              { programIdIndex: i(SYSTEM_PROGRAM), accounts: [0, i(addrs.dst)], data: base58.decode(createAccount), stackHeight: 3 },
              // ATA → Token InitializeAccount3 (no relayer)
              { programIdIndex: i(TOKEN_PROGRAM), accounts: [i(addrs.dst), i(addrs.mint)], data: base58.decode(new Uint8Array([18])), stackHeight: 3 },
              // unknot → Token TransferChecked vault → destination, signed by the round PDA (no relayer)
              { programIdIndex: i(TOKEN_PROGRAM), accounts: [i(addrs.vault), i(addrs.mint), i(addrs.dst), i(addrs.round)], data: base58.decode(new Uint8Array([12])), stackHeight: 2 },
            ],
          },
        ],
        spend: 2_039_280n + 5_000n,
      };
    });
    await relayTransaction(wire, deps(rpc));
    assert.equal(rpc.sent.length, 1);
  });

  test("add_member signed by operator (server), then admin (browser), relayer last", async () => {
    const operator = await generateKeyPairSigner();
    const admin = await generateKeyPairSigner();
    const ix = getAddMemberInstruction({
      operator,
      admin: createNoopSigner(admin.address),
      payer: payerSlot(),
      cluster: addrs.cluster,
      member: addrs.member,
      vatHash: new Uint8Array(32),
      name: new Uint8Array(32),
      vat: new Uint8Array(16),
      opsKey: sellerOps.address,
      payoutOwner: admin.address,
    });
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(relayer.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: addrs.dst as unknown as Blockhash, lastValidBlockHeight: 1n }, m),
      (m) => appendTransactionMessageInstructions([ix], m),
    );
    const fromServer = await partiallySignTransaction([operator.keyPair], compileTransaction(message));
    const rpc = new FakeRpc(honestSim(() => addrs.member));
    // Without the admin signature the relayer refuses.
    await expectRejection(relayTransaction(getBase64EncodedWireTransaction(fromServer), deps(rpc)), "MISSING_SIGNATURE", rpc);
    const fromBrowser = await partiallySignTransaction([admin.keyPair], fromServer);
    await relayTransaction(getBase64EncodedWireTransaction(fromBrowser), deps(rpc));
    const sent = getTransactionDecoder().decode(getBase64Encoder().encode(rpc.sent[0]!));
    for (const k of [operator, admin, relayer]) {
      assert.ok(await verifySignature(k.keyPair.publicKey, sent.signatures[k.address]!, sent.messageBytes));
    }
  });
});

describe("relayer rejects", () => {
  test("the Associated Token program at top level (plan 6a-2: only unknot and ComputeBudget)", async () => {
    const ataCreate = (funder: Address, signerRole = AccountRole.WRITABLE_SIGNER): Instruction => ({
      programAddress: ATA_PROGRAM,
      accounts: [
        { address: funder, role: signerRole },
        { address: addrs.dst, role: AccountRole.WRITABLE },
        { address: sellerOps.address, role: AccountRole.READONLY },
        { address: addrs.mint, role: AccountRole.READONLY },
        { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
        { address: TOKEN_PROGRAM, role: AccountRole.READONLY },
      ],
      data: new Uint8Array([1]),
    });
    const rpc = new FakeRpc(() => ({ err: null, logs: [], innerInstructions: [], spend: 2_039_280n }));
    // Funded by the relayer: it may only be an unknot instruction's payer.
    await expectRejection(relayTransaction(await browserTx([ataCreate(relayer.address), createInvoiceIx()]), deps(rpc)), "FEE_PAYER_NOT_ALLOWED_HERE", rpc);
    // Funded by the member: the program itself is not allowed.
    await expectRejection(relayTransaction(await browserTx([ataCreate(sellerOps.address), createInvoiceIx()]), deps(rpc)), "PROGRAM_NOT_ALLOWED", rpc);
  });

  test("a program outside the allowlist", async () => {
    const transfer: Instruction = {
      programAddress: SYSTEM_PROGRAM,
      accounts: [
        { address: sellerOps.address, role: AccountRole.WRITABLE_SIGNER },
        { address: addrs.dst, role: AccountRole.WRITABLE },
      ],
      data: new Uint8Array([2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]),
    };
    const rpc = new FakeRpc(honestSim(() => addrs.invoice));
    await expectRejection(relayTransaction(await browserTx([createInvoiceIx(), transfer]), deps(rpc)), "PROGRAM_NOT_ALLOWED", rpc);
    assert.equal(rpc.simulated, 0, "rejected before simulation");
  });

  test("the fee payer in a top-level token instruction", async () => {
    const tokenTransfer: Instruction = {
      programAddress: TOKEN_PROGRAM,
      accounts: [
        { address: addrs.src, role: AccountRole.WRITABLE },
        { address: addrs.dst, role: AccountRole.WRITABLE },
        { address: relayer.address, role: AccountRole.READONLY_SIGNER },
      ],
      data: new Uint8Array([3, 1, 0, 0, 0, 0, 0, 0, 0]),
    };
    const rpc = new FakeRpc(honestSim(() => addrs.invoice));
    await expectRejection(relayTransaction(await browserTx([tokenTransfer], []), deps(rpc)), "FEE_PAYER_IN_TOKEN_INSTRUCTION", rpc);
  });

  test("the fee payer in a token instruction made by a CPI", async () => {
    const wire = await browserTx([depositIx(addrs.src)]);
    const rpc = new FakeRpc((w) => ({
      err: null,
      logs: [],
      innerInstructions: [
        {
          index: 0,
          instructions: [
            {
              programIdIndex: accountIndex(w, TOKEN_PROGRAM),
              accounts: [accountIndex(w, addrs.src), accountIndex(w, addrs.mint), accountIndex(w, addrs.vault), 0],
              data: base58.decode(new Uint8Array([12, 64, 66, 15, 0, 0, 0, 0, 0, 6])),
              stackHeight: 2,
            },
          ],
        },
      ],
      spend: 5_000n,
    }));
    await expectRejection(relayTransaction(wire, deps(rpc)), "FEE_PAYER_IN_TOKEN_INSTRUCTION", rpc);
  });

  test("a transaction that would take more than 0.01 SOL from the relayer", async () => {
    const wire = await browserTx([createInvoiceIx()]);
    const rpc = new FakeRpc((w) => ({ ...honestSim(() => addrs.invoice)(w), spend: 10_000_001n }));
    await expectRejection(relayTransaction(wire, deps(rpc)), "LAMPORT_LIMIT_EXCEEDED", rpc);

    // A priority fee that would alone exceed the limit is stopped by the price cap, before simulation.
    const price = new Uint8Array(9);
    price[0] = 3;
    price.set(getU64Encoder().encode(100_000_000n), 1); // micro-lamports per CU, × 200_000 CU = 20_000_000 lamports
    const rpc2 = new FakeRpc(honestSim(() => addrs.invoice));
    const wire2 = await browserTx([{ programAddress: COMPUTE_BUDGET_PROGRAM, data: price }, createInvoiceIx()]);
    await expectRejection(relayTransaction(wire2, deps(rpc2)), "COMPUTE_BUDGET_NOT_ALLOWED", rpc2);
    assert.equal(rpc2.simulated, 0);
  });

  test("the fee payer as another writable account of an unknot instruction", async () => {
    const rpc = new FakeRpc(honestSim(() => addrs.invoice));
    // accept_invoice with the relayer in the writable `invoice` slot
    const accept = getAcceptInvoiceInstruction({ debtorOps: sellerOps, debtor: addrs.debtor, invoice: relayer.address });
    await expectRejection(relayTransaction(await browserTx([accept]), deps(rpc)), "FEE_PAYER_NOT_ALLOWED_HERE", rpc);
    // deposit_budget with the relayer as the writable `source` token account
    await expectRejection(relayTransaction(await browserTx([depositIx(relayer.address)]), deps(rpc)), "FEE_PAYER_NOT_ALLOWED_HERE", rpc);
    // create_invoice with the relayer as the new `invoice` account
    await expectRejection(
      relayTransaction(await browserTx([createInvoiceIx({ invoice: relayer.address })]), deps(rpc)),
      "FEE_PAYER_NOT_ALLOWED_HERE",
      rpc,
    );
  });

  test("the fee payer as a remaining account", async () => {
    const ix = createInvoiceIx();
    const withExtra = { ...ix, accounts: [...ix.accounts, { address: relayer.address, role: AccountRole.WRITABLE }] };
    const rpc = new FakeRpc(honestSim(() => addrs.invoice));
    await expectRejection(relayTransaction(await browserTx([withExtra]), deps(rpc)), "FEE_PAYER_NOT_ALLOWED_HERE", rpc);
  });

  test("a CPI that moves the relayer's lamports outside account creation", async () => {
    const wire = await browserTx([createInvoiceIx()]);
    const rpc = new FakeRpc((w) => ({
      err: null,
      logs: [],
      innerInstructions: [
        {
          index: 0,
          instructions: [
            {
              programIdIndex: accountIndex(w, SYSTEM_PROGRAM),
              accounts: [0, accountIndex(w, addrs.invoice)],
              data: base58.decode(new Uint8Array([2, 0, 0, 0, 0xe8, 0x03, 0, 0, 0, 0, 0, 0])),
              stackHeight: 2,
            },
          ],
        },
      ],
      spend: 1_000n,
    }));
    await expectRejection(relayTransaction(wire, deps(rpc)), "FEE_PAYER_NOT_ALLOWED_HERE", rpc);
  });

  test("a transaction whose fee payer is not the relayer, or that lacks a member signature, or fails simulation", async () => {
    const rpc = new FakeRpc(honestSim(() => addrs.invoice));
    const other = await generateKeyPairSigner();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(other.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: addrs.dst as unknown as Blockhash, lastValidBlockHeight: 1n }, m),
      (m) => appendTransactionMessageInstructions([createInvoiceIx()], m),
    );
    const wrongPayer = getBase64EncodedWireTransaction(await partiallySignTransaction([sellerOps.keyPair, other.keyPair], compileTransaction(message)));
    await expectRejection(relayTransaction(wrongPayer, deps(rpc)), "FEE_PAYER_NOT_RELAYER", rpc);

    await expectRejection(relayTransaction(await browserTx([createInvoiceIx()], []), deps(rpc)), "MISSING_SIGNATURE", rpc);

    const failing = new FakeRpc(() => ({ err: { InstructionError: [0, { Custom: 6003 }] }, logs: [], innerInstructions: null, spend: 0n }));
    await expectRejection(relayTransaction(await browserTx([createInvoiceIx()]), deps(failing)), "SIMULATION_FAILED", failing);

    await expectRejection(relayTransaction("not base64!", deps(rpc)), "MALFORMED_TRANSACTION", rpc);
  });

  test("anything while the relayer is below 0.5 SOL", async () => {
    const rpc = new FakeRpc(honestSim(() => addrs.invoice));
    rpc.balance = SOL / 4n;
    await expectRejection(relayTransaction(await browserTx([createInvoiceIx()]), deps(rpc)), "RELAYER_LOW_BALANCE", rpc);
  });
});
