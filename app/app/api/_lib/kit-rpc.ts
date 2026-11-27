// RelayRpc backed by a Kit RPC client.

import type { Address, Base64EncodedWireTransaction, Rpc, Signature, SolanaRpcApi } from "@solana/kit";
import type { RelayRpc } from "./relay.ts";
import type { SimulatedInnerInstruction, SimulationOutcome } from "./relay-policy.ts";

const COMMITMENT = "confirmed" as const;

interface RawInner {
  programIdIndex: number;
  accounts: readonly number[];
  data: string;
  stackHeight?: number | null;
}

export function kitRelayRpc(rpc: Rpc<SolanaRpcApi>): RelayRpc {
  return {
    async getBalance(address: Address): Promise<bigint> {
      const { value } = await rpc.getBalance(address, { commitment: COMMITMENT }).send();
      return BigInt(value);
    },
    async simulate(wireBase64: string, relayer: Address): Promise<SimulationOutcome> {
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
        index: number;
        instructions: readonly RawInner[];
      }[];
      return {
        err: value.err,
        logs: value.logs ?? null,
        innerInstructions: groups.map((g) => ({
          index: g.index,
          instructions: g.instructions.map(
            (ix): SimulatedInnerInstruction => ({
              programIdIndex: ix.programIdIndex,
              accounts: ix.accounts,
              data: ix.data,
              stackHeight: ix.stackHeight ?? null,
            }),
          ),
        })),
        // A missing account after simulation means the relayer was drained: count it as zero.
        relayerLamportsAfter: relayerAccount ? BigInt(relayerAccount.lamports) : 0n,
      };
    },
    async send(wireBase64: string): Promise<Signature> {
      return rpc
        .sendTransaction(wireBase64 as Base64EncodedWireTransaction, {
          encoding: "base64",
          preflightCommitment: COMMITMENT,
        })
        .send();
    },
  };
}
