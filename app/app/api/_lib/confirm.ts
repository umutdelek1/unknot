// Sending and confirming transactions the server itself built and signed. Server only.
//
// A program refusal is reported by its SPEC name (docs/SPEC.md "Hata kodları"), whether it shows up
// in the RPC's preflight simulation or in the confirmed transaction status.

import { isSolanaError, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE } from "@solana/kit";
import type { Base64EncodedWireTransaction, Rpc, Signature, SolanaRpcApi } from "@solana/kit";
import { customErrorCode, unknotErrorName, UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { RelayRejection } from "./relay-policy.ts";

/** The unknot program refused the transaction; `errorName` is the SPEC name. */
export class ProgramRejection extends Error {
  readonly errorName: string;
  readonly details: { error: string; signature?: string; logs?: readonly string[] };
  constructor(errorName: string, message: string, details: { signature?: string; logs?: readonly string[] } = {}) {
    super(message);
    this.name = "ProgramRejection";
    this.errorName = errorName;
    this.details = { error: errorName, ...details };
  }
}

/** SPEC name of the unknot error in a transaction error, else null. */
export function programErrorName(err: unknown): string | null {
  const code = customErrorCode(err);
  return code === null ? null : unknotErrorName(code);
}

const FAILED_LINE = new RegExp(`^Program ${UNKNOT_PROGRAM_ADDRESS} failed: custom program error: 0x([0-9a-f]+)$`, "i");

/** SPEC name from simulation logs ("Program <unknot> failed: custom program error: 0x…"), else null. */
export function programErrorNameFromLogs(logs: readonly string[] | null | undefined): string | null {
  for (const line of logs ?? []) {
    const m = FAILED_LINE.exec(line);
    if (m) return unknotErrorName(parseInt(m[1]!, 16));
  }
  return null;
}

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
        const name = programErrorName(status.err);
        if (name) throw new ProgramRejection(name, `transaction failed: ${name}`, { signature });
        throw new RelayRejection("SEND_FAILED", "transaction failed on chain", 422, { signature, err: status.err });
      }
      if (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized") return;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new RelayRejection("SEND_FAILED", "transaction was not confirmed in time", 504, { signature });
}

/** Sends with preflight and waits for `confirmed`. A preflight refusal by the program throws its SPEC name. */
export async function sendAndConfirm(rpc: Rpc<SolanaRpcApi>, wire: Base64EncodedWireTransaction): Promise<Signature> {
  let signature: Signature;
  try {
    signature = await rpc.sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" }).send();
  } catch (e) {
    if (isSolanaError(e, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE)) {
      const logs = (e.context as { logs?: readonly string[] | null }).logs ?? undefined;
      const name = programErrorNameFromLogs(logs);
      if (name) throw new ProgramRejection(name, `transaction failed: ${name}`, logs ? { logs } : {});
    }
    throw new RelayRejection("SEND_FAILED", e instanceof Error ? e.message : String(e), 502);
  }
  await confirmSignature(rpc, signature);
  return signature;
}
