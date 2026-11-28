// RelayRpc backed by a Kit RPC client.

import {
  getBase58Decoder,
  type Address,
  type Base64EncodedWireTransaction,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
} from "@solana/kit";
import { fetchInvoices } from "@unknot/client";
import type { RelayRpc } from "./relay.ts";
import {
  ATA_PROGRAM,
  decodeTransaction,
  SYSTEM_PROGRAM,
  type SimulatedInnerInstruction,
  type SimulationOutcome,
} from "./relay-policy.ts";

const COMMITMENT = "confirmed" as const;

export function kitRelayRpc(rpc: Rpc<SolanaRpcApi>): RelayRpc {
  return {
    async getBalance(address: Address): Promise<bigint> {
      const { value } = await rpc.getBalance(address, { commitment: COMMITMENT }).send();
      return BigInt(value);
    },
    async invoiceCount(cluster: Address): Promise<number> {
      return (await fetchInvoices(rpc, cluster)).length;
    },
    async simulate(wireBase64: string, relayer: Address): Promise<SimulationOutcome> {
      const keys = decodeTransaction(wireBase64).message.staticAccounts;
      const { value } = await rpc
        .simulateTransaction(wireBase64 as Base64EncodedWireTransaction, {
          encoding: "base64",
          commitment: COMMITMENT,
          sigVerify: false,
          replaceRecentBlockhash: false,
          innerInstructions: true,
          accounts: { addresses: [relayer], encoding: "base64" },
        })
        .send();
      const relayerAccount = value.accounts?.[0];
      const groups = (value.innerInstructions ?? []) as unknown as readonly {
        index: number | bigint;
        instructions: readonly unknown[];
      }[];
      return {
        err: value.err,
        logs: value.logs ?? null,
        innerInstructions: groups.map((g) => ({
          index: Number(g.index),
          instructions: g.instructions.map((ix) => normalizeInnerInstruction(ix, keys)),
        })),
        // A missing account after simulation means the relayer was drained: count it as zero.
        relayerLamportsAfter: relayerAccount ? BigInt(relayerAccount.lamports) : 0n,
      };
    },
    async send(wireBase64: string, options?: { skipPreflight?: boolean }): Promise<Signature> {
      return rpc
        .sendTransaction(wireBase64 as Base64EncodedWireTransaction, {
          encoding: "base64",
          preflightCommitment: COMMITMENT,
          skipPreflight: options?.skipPreflight ?? false,
        })
        .send();
    },
  };
}

const base58 = getBase58Decoder();
/** A tag no System or ATA instruction has: the policy rejects it wherever the relayer appears. */
const UNKNOWN_TAG = new Uint8Array([255, 255, 255, 255]);

function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) stringsIn(v, out);
  return out;
}

/**
 * The validator returns the inner instructions of a simulation in jsonParsed
 * form whatever the transaction encoding: System, ATA and Token instructions as
 * `{ program, programId, parsed: { type, info } }`, other programs as
 * `{ programId, accounts: [address], data }`, rarely compiled
 * (`programIdIndex`). This turns all three into the compiled shape the policy
 * checks: account positions as indices into the transaction's static keys,
 * base58 data. For the parsed types the policy allows (System createAccount,
 * createAccountAllowPrefund and transfer, ATA create and createIdempotent) the
 * accounts are rebuilt in instruction order and the data is the instruction's
 * tag. Any other parsed instruction gets an unknown tag and every address it
 * mentions, so the relayer appearing in it is rejected.
 */
export function normalizeInnerInstruction(ix: unknown, keys: readonly Address[]): SimulatedInnerInstruction {
  const r = ix as Record<string, unknown>;
  const stackHeight = r.stackHeight === undefined || r.stackHeight === null ? null : Number(r.stackHeight);
  const indexOf = (a: unknown) => (typeof a === "string" ? keys.indexOf(a as Address) : -1);
  if ("programIdIndex" in r) {
    return {
      programIdIndex: Number(r.programIdIndex),
      accounts: ((r.accounts as (number | bigint)[] | undefined) ?? []).map(Number),
      data: String(r.data ?? ""),
      stackHeight,
    };
  }
  const programIdIndex = indexOf(r.programId);
  if (!("parsed" in r)) {
    return {
      programIdIndex,
      accounts: ((r.accounts as unknown[] | undefined) ?? []).map(indexOf),
      data: String(r.data ?? ""),
      stackHeight,
    };
  }
  const parsed = r.parsed;
  const type = typeof parsed === "object" && parsed !== null ? (parsed as { type?: unknown }).type : undefined;
  const info =
    typeof parsed === "object" && parsed !== null ? ((parsed as { info?: Record<string, unknown> }).info ?? {}) : {};
  let accounts: unknown[];
  let data: Uint8Array;
  if (r.programId === SYSTEM_PROGRAM && type === "createAccount") {
    accounts = [info.source, info.newAccount];
    data = new Uint8Array([0, 0, 0, 0]);
  } else if (r.programId === SYSTEM_PROGRAM && type === "createAccountAllowPrefund") {
    // Anchor's init of an address that already holds lamports (SIMD-0312); without this
    // the relayer would refuse every init of a prefunded PDA (security review 1, H-1).
    // Order: new account, then the funding account, absent when no lamports move.
    accounts = info.source === undefined ? [info.newAccount] : [info.newAccount, info.source];
    data = new Uint8Array([13, 0, 0, 0]);
  } else if (r.programId === SYSTEM_PROGRAM && type === "transfer") {
    accounts = [info.source, info.destination];
    data = new Uint8Array([2, 0, 0, 0]);
  } else if (r.programId === ATA_PROGRAM && (type === "create" || type === "createIdempotent")) {
    accounts = [info.source, info.account, info.wallet, info.mint, info.systemProgram, info.tokenProgram];
    data = new Uint8Array([type === "create" ? 0 : 1]);
  } else {
    accounts = stringsIn(info);
    data = UNKNOWN_TAG;
  }
  return { programIdIndex, accounts: accounts.map(indexOf), data: base58.decode(data), stackHeight };
}
