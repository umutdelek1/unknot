// Relay pipeline: decode → static policy → simulate → simulation policy → sign last → send.
// The RPC is behind a small interface so tests can run the whole pipeline offline.

import {
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  signTransaction,
  type Address,
  type Base64EncodedWireTransaction,
  type GetBalanceApi,
  type KeyPairSigner,
  type Rpc,
  type SendTransactionApi,
  type Signature,
  type SimulateTransactionApi,
} from "@solana/kit";
import {
  ATA_PROGRAM,
  attackFailure,
  checkSimulation,
  checkTransactionStatic,
  decodeTransaction,
  RelayRejection,
  SYSTEM_PROGRAM,
  type AttackFailure,
  type RelayPolicy,
  type SimulatedInnerInstruction,
  type SimulationOutcome,
} from "./relay-policy.ts";

/** Below this balance the relayer stops relaying (plan 6a-6): 0.5 SOL. */
export const RELAYER_MIN_BALANCE = 500_000_000n;

export interface RelayRpc {
  getBalance(address: Address): Promise<bigint>;
  /** sigVerify off (the relayer has not signed yet), inner instructions on, relayer account returned. */
  simulate(wireBase64: string, relayer: Address): Promise<SimulationOutcome>;
  send(wireBase64: string, options?: { skipPreflight?: boolean }): Promise<Signature>;
}

export interface RelayDeps {
  rpc: RelayRpc;
  relayer: KeyPairSigner;
  policy: Omit<RelayPolicy, "relayer">;
}

export interface RelayResult {
  signature: Signature;
  relayerSpend: bigint;
  /**
   * Set when an attack transaction was sent although its simulation failed
   * (rule 6a-5): it lands on chain as a failed transaction with this error.
   */
  recordedFailure?: AttackFailure;
}

export interface RelayRequest {
  /** base64 wire transaction, every signature but the relayer's present. */
  transaction: string;
  /** Attack panel: record an expected failure on chain (rule 6a-5). */
  attack?: boolean;
}

export async function relayTransaction(request: RelayRequest, deps: RelayDeps): Promise<RelayResult> {
  const policy: RelayPolicy = { ...deps.policy, relayer: deps.relayer.address };
  const wireBase64 = request.transaction;
  const decoded = decodeTransaction(wireBase64);
  const staticResult = checkTransactionStatic(decoded, policy);

  // Balance first, simulation second: a concurrent transaction landing in between
  // can only make the simulated spend look larger, never smaller.
  const before = await deps.rpc.getBalance(policy.relayer);
  if (before < RELAYER_MIN_BALANCE) {
    throw new RelayRejection(
      "RELAYER_LOW_BALANCE",
      "The sandbox relayer is out of devnet SOL; the sandbox is read-only until it is refilled.",
      503,
    );
  }
  const sim = await deps.rpc.simulate(wireBase64, policy.relayer);

  let recordedFailure: AttackFailure | undefined;
  let relayerSpend: bigint;
  if (sim.err && request.attack) {
    // A failed transaction changes no state; the relayer loses only the fee,
    // which the static check already bounded.
    const failure = attackFailure(decoded, sim.err, policy);
    if (!failure) {
      throw new RelayRejection(
        "ATTACK_NOT_RECORDABLE",
        "only failures with an unknot error (or a duplicate invoice number) are recorded on chain",
        422,
        { err: sim.err, logs: sim.logs },
      );
    }
    recordedFailure = failure;
    relayerSpend = staticResult.fee;
  } else {
    relayerSpend = checkSimulation(decoded, staticResult, before, sim, policy).relayerSpend;
  }

  // The relayer always signs last, over exactly the bytes that were checked.
  const signed = await signTransaction([deps.relayer.keyPair], decoded.transaction);
  let signature: Signature;
  try {
    signature = await deps.rpc.send(getBase64EncodedWireTransaction(signed), {
      skipPreflight: recordedFailure !== undefined,
    });
  } catch (e) {
    throw new RelayRejection("SEND_FAILED", e instanceof Error ? e.message : String(e), 502);
  }
  return recordedFailure ? { signature, relayerSpend, recordedFailure } : { signature, relayerSpend };
}

/** RelayRpc over a @solana/kit RPC client. */
export function kitRelayRpc(rpc: Rpc<GetBalanceApi & SimulateTransactionApi & SendTransactionApi>): RelayRpc {
  return {
    async getBalance(address) {
      const { value } = await rpc.getBalance(address, { commitment: "confirmed" }).send();
      return BigInt(value);
    },
    async simulate(wireBase64, relayer) {
      const keys = decodeTransaction(wireBase64).message.staticAccounts;
      const { value } = await rpc
        .simulateTransaction(wireBase64 as Base64EncodedWireTransaction, {
          encoding: "base64",
          sigVerify: false,
          replaceRecentBlockhash: false,
          innerInstructions: true,
          commitment: "confirmed",
          accounts: { addresses: [relayer], encoding: "base64" },
        })
        .send();
      const relayerAccount = value.accounts?.[0];
      return {
        err: value.err,
        logs: value.logs,
        innerInstructions: (value.innerInstructions ?? []).map((group) => ({
          index: Number(group.index),
          instructions: group.instructions.map((ix) => normalizeInnerInstruction(ix, keys)),
        })),
        // An account that no longer exists after the simulation has 0 lamports.
        relayerLamportsAfter: relayerAccount ? BigInt(relayerAccount.lamports) : 0n,
      };
    },
    async send(wireBase64, options) {
      return rpc
        .sendTransaction(wireBase64 as Base64EncodedWireTransaction, {
          encoding: "base64",
          skipPreflight: options?.skipPreflight ?? false,
          preflightCommitment: "confirmed",
        })
        .send();
    },
  };
}

const base58 = getBase58Decoder();
/** A tag no System or ATA instruction has: the policy rejects it wherever the relayer appears. */
const UNKNOWN_TAG = new Uint8Array([255, 255, 255, 255]);

function addressesIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) addressesIn(v, out);
  else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) addressesIn(v, out);
  return out;
}

/**
 * The validator returns inner instructions of a simulation in jsonParsed form
 * whatever the transaction encoding: System, ATA and Token instructions as
 * `{ program, programId, parsed: { type, info } }`, others as
 * `{ programId, accounts: [address], data }`, rarely compiled. This turns all
 * three into the compiled shape the policy checks (account positions as
 * indices into the transaction's static keys, base58 data). For the parsed
 * types the policy allows, the accounts are rebuilt in their instruction
 * order and the data is the instruction's tag; any other parsed instruction
 * gets an unknown tag and every address it mentions, so the relayer
 * appearing in it is rejected.
 */
export function normalizeInnerInstruction(ix: unknown, keys: readonly Address[]): SimulatedInnerInstruction {
  const r = ix as Record<string, unknown>;
  const stackHeight = r.stackHeight === undefined || r.stackHeight === null ? null : Number(r.stackHeight);
  const indexOf = (a: unknown) => (typeof a === "string" ? keys.indexOf(a as Address) : -1);
  if ("programIdIndex" in r) {
    return {
      programIdIndex: Number(r.programIdIndex),
      accounts: (r.accounts as (number | bigint)[]).map(Number),
      data: String(r.data),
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
  const parsed = r.parsed as { type?: unknown; info?: Record<string, unknown> } | string;
  const type = typeof parsed === "object" && parsed !== null ? parsed.type : undefined;
  const info = typeof parsed === "object" && parsed !== null ? (parsed.info ?? {}) : {};
  let accounts: unknown[];
  let data: Uint8Array;
  if (r.programId === SYSTEM_PROGRAM && type === "createAccount") {
    accounts = [info.source, info.newAccount];
    data = new Uint8Array([0, 0, 0, 0]);
  } else if (r.programId === SYSTEM_PROGRAM && type === "transfer") {
    accounts = [info.source, info.destination];
    data = new Uint8Array([2, 0, 0, 0]);
  } else if (r.programId === ATA_PROGRAM && (type === "create" || type === "createIdempotent")) {
    accounts = [info.source, info.account, info.wallet, info.mint, info.systemProgram, info.tokenProgram];
    data = new Uint8Array([type === "create" ? 0 : 1]);
  } else {
    accounts = addressesIn(info);
    data = UNKNOWN_TAG;
  }
  return { programIdIndex, accounts: accounts.map(indexOf), data: base58.decode(data), stackHeight };
}
