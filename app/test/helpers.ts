// Shared test helpers: real transactions built with the Codama client, and a
// fake RPC that records what the relayer would send.

import {
  generateKeyPairSigner,
  getBase64Encoder,
  getTransactionDecoder,
  type Address,
  type Blockhash,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import {
  deriveAta,
  getClaimInstruction,
  getCreateInvoiceInstruction,
  relayerPlaceholder,
  TOKEN_PROGRAM_ADDRESS,
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
} from "@unknot/client";
import type { RelayRpc } from "../app/api/_lib/relay.ts";
import type { SimulationOutcome } from "../app/api/_lib/relay-policy.ts";

export const SYSTEM_PROGRAM = "11111111111111111111111111111111" as Address;
export const SOL = 1_000_000_000n;

export const key = async (): Promise<Address> => (await generateKeyPairSigner()).address;

export async function fakeBlockhash() {
  return { blockhash: (await key()) as unknown as Blockhash, lastValidBlockHeight: 1_000n };
}

export function decodeWire(wire: string) {
  return getTransactionDecoder().decode(getBase64Encoder().encode(wire));
}

/** A claim of `member`'s share to `destination` (relayer placeholder as payer). */
export async function claimInstruction(relayer: Address, opts: { destination?: Address; payer?: Address } = {}) {
  const k = await key();
  const owner = await key();
  const mint = await key();
  const [ata] = await deriveAta(owner, mint);
  return getClaimInstruction({
    destination: opts.destination ?? ata,
    member: k,
    payoutOwner: owner,
    cluster: await key(),
    round: await key(),
    memberRound: await key(),
    vault: await key(),
    mint,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    payer: relayerPlaceholder(opts.payer ?? relayer),
    systemProgram: SYSTEM_PROGRAM,
  });
}

export async function createInvoiceInstruction(relayer: Address, sellerOps: KeyPairSigner) {
  return getCreateInvoiceInstruction({
    sellerOps,
    payer: relayerPlaceholder(relayer),
    cluster: await key(),
    seller: await key(),
    debtor: await key(),
    invoice: await key(),
    systemProgram: SYSTEM_PROGRAM,
    invKey: new Uint8Array(32),
    amount: 1_000_000_000n,
    dueTs: 0n,
    ublHash: new Uint8Array(32),
  });
}

export interface FakeRpc extends RelayRpc {
  sent: { wire: string; skipPreflight: boolean }[];
}

/** RelayRpc that simulates with `sim` (relayer balance unchanged unless given) and records sends. */
export function fakeRpc(opts: { balance?: bigint; sim?: Partial<SimulationOutcome> } = {}): FakeRpc {
  const balance = opts.balance ?? 10n * SOL;
  const sent: FakeRpc["sent"] = [];
  return {
    sent,
    async getBalance() {
      return balance;
    },
    async simulate() {
      return {
        err: null,
        logs: [],
        innerInstructions: [],
        relayerLamportsAfter: balance,
        ...opts.sim,
      };
    },
    async send(wire, options) {
      sent.push({ wire, skipPreflight: options?.skipPreflight ?? false });
      return "1111111111111111111111111111111111111111111111111111111111111111" as Signature;
    },
  };
}
