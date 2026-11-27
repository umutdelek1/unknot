// Relay pipeline: decode → static policy → simulate → simulation policy → sign last → send.
// The RPC is behind a small interface so tests can run the whole pipeline offline.

import {
  getBase64EncodedWireTransaction,
  signTransaction,
  type Address,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import {
  attackFailure,
  checkSimulation,
  checkTransactionStatic,
  decodeTransaction,
  RelayRejection,
  type AttackFailure,
  type RelayPolicy,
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

export interface RelayOptions {
  /** Attack panel: record an expected failure on chain (rule 6a-5). */
  attack?: boolean;
}

export async function relayTransaction(
  wireBase64: string,
  deps: RelayDeps,
  options: RelayOptions = {},
): Promise<RelayResult> {
  const policy: RelayPolicy = { ...deps.policy, relayer: deps.relayer.address };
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
  if (sim.err && options.attack) {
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
