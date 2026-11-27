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
  checkSimulation,
  checkTransactionStatic,
  decodeTransaction,
  RelayRejection,
  type RelayPolicy,
  type SimulationOutcome,
} from "./relay-policy.ts";

/** Below this balance the relayer stops relaying (plan 6a-6): 0.5 SOL. */
export const RELAYER_MIN_BALANCE = 500_000_000n;

export interface RelayRpc {
  getBalance(address: Address): Promise<bigint>;
  /** sigVerify off (the relayer has not signed yet), inner instructions on, relayer account returned. */
  simulate(wireBase64: string, relayer: Address): Promise<SimulationOutcome>;
  send(wireBase64: string): Promise<Signature>;
}

export interface RelayDeps {
  rpc: RelayRpc;
  relayer: KeyPairSigner;
  policy: Omit<RelayPolicy, "relayer">;
}

export interface RelayResult {
  signature: Signature;
  relayerSpend: bigint;
}

export async function relayTransaction(wireBase64: string, deps: RelayDeps): Promise<RelayResult> {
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
  const { relayerSpend } = checkSimulation(decoded, staticResult, before, sim, policy);

  // The relayer always signs last, over exactly the bytes that were checked.
  const signed = await signTransaction([deps.relayer.keyPair], decoded.transaction);
  let signature: Signature;
  try {
    signature = await deps.rpc.send(getBase64EncodedWireTransaction(signed));
  } catch (e) {
    throw new RelayRejection("SEND_FAILED", e instanceof Error ? e.message : String(e), 502);
  }
  return { signature, relayerSpend };
}
