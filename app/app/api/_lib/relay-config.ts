// The relayer policy wired to the Codama client (IDL-driven account names,
// instruction names and error names). Server only.

import {
  UNKNOT_PROGRAM_ADDRESS,
  unknotErrorName,
  unknotInstructionAccountNames,
  unknotInstructionName,
} from "@unknot/client";
import type { DecodedTransaction, RelayPolicy } from "./relay-policy.ts";

export function clientRelayPolicy(): Omit<RelayPolicy, "relayer"> {
  return {
    unknotProgram: UNKNOT_PROGRAM_ADDRESS,
    unknotAccountNames: unknotInstructionAccountNames,
    unknotInstructionName,
    unknotErrorName: (code) => unknotErrorName(code),
  };
}

/**
 * The account in the `cluster` position of the first unknot instruction that
 * has one (rate limiting per cluster, plan 6a-6); null when none does
 * (accept_invoice names no cluster).
 */
export function clusterOfTransaction(decoded: DecodedTransaction, policy: Omit<RelayPolicy, "relayer">): string | null {
  const keys = decoded.message.staticAccounts;
  for (const ix of decoded.message.instructions) {
    if (keys[ix.programAddressIndex] !== policy.unknotProgram) continue;
    const data = ix.data instanceof Uint8Array ? ix.data : new Uint8Array(ix.data ?? []);
    const pos = policy.unknotAccountNames(data)?.indexOf("cluster") ?? -1;
    const index = pos >= 0 ? ix.accountIndices?.[pos] : undefined;
    if (index !== undefined && keys[index]) return keys[index];
  }
  return null;
}
