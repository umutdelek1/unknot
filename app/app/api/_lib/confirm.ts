// Waits for a transaction the server itself sent. Server only.

import type { Rpc, Signature, SolanaRpcApi } from "@solana/kit";
import { customErrorCode, unknotErrorName } from "@unknot/client";
import { RelayRejection } from "./relay-policy.ts";

/** Polls getSignatureStatuses until `confirmed`; a failed transaction is reported by its program error name. */
export async function confirmSignature(
  rpc: Rpc<SolanaRpcApi>,
  signature: Signature,
  { timeoutMs = 45_000, pollMs = 400 }: { timeoutMs?: number; pollMs?: number } = {},
): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const { value } = await rpc.getSignatureStatuses([signature]).send();
    const status = value[0];
    if (status) {
      if (status.err) {
        const code = customErrorCode(status.err);
        const name = code === null ? null : unknotErrorName(code);
        throw new RelayRejection("SEND_FAILED", name ? `transaction failed: ${name}` : "transaction failed on chain", 422, {
          error: name,
          signature,
        });
      }
      if (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized") return;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new RelayRejection("SEND_FAILED", "transaction was not confirmed in time", 504, { signature });
}
