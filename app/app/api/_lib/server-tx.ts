// Transactions the server builds and signs itself (init_cluster, open_round,
// settle_round). They take no signature or data from the browser, so they do
// not go through the relayer policy (plan 6a-7): the relayer pays, the server
// role (operator or solver) signs. Each one is simulated first, so a program
// error comes back with its unknot name before anything is sent.

import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type Rpc,
  type Signature,
  type SolanaRpcApi,
} from "@solana/kit";
import { ApiError, describeTransactionError } from "./http.ts";

export type ServerRpc = Rpc<SolanaRpcApi>;

const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111" as Address;
/** Upper bound for the measuring simulation. */
const SIMULATION_CU_LIMIT = 1_400_000;
const CONFIRM_POLL_MS = 1_000;
const CONFIRM_TIMEOUT_MS = 60_000;

/** SetComputeUnitLimit (tag 2, u32) and SetComputeUnitPrice (tag 3, u64 micro-lamports). */
export function computeBudgetInstructions(units: number, microLamports: bigint): Instruction[] {
  const limit = new Uint8Array(5);
  limit[0] = 2;
  new DataView(limit.buffer).setUint32(1, units, true);
  const price = new Uint8Array(9);
  price[0] = 3;
  new DataView(price.buffer).setBigUint64(1, microLamports, true);
  return [
    { programAddress: COMPUTE_BUDGET_PROGRAM, data: limit },
    { programAddress: COMPUTE_BUDGET_PROGRAM, data: price },
  ];
}

async function message(rpc: ServerRpc, feePayer: KeyPairSigner, instructions: readonly Instruction[]) {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  return pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(feePayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
}

export interface SimulationReport {
  unitsConsumed: bigint;
  logs: readonly string[];
}

/** Simulates without signatures; a failure becomes ApiError PROGRAM_ERROR with the unknot error name. */
export async function simulateServerTransaction(
  rpc: ServerRpc,
  feePayer: KeyPairSigner,
  instructions: readonly Instruction[],
): Promise<SimulationReport> {
  const m = await message(rpc, feePayer, instructions);
  const wire = getBase64EncodedWireTransaction(compileTransaction(m));
  const { value } = await rpc
    .simulateTransaction(wire, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" })
    .send();
  const logs = value.logs ?? [];
  if (value.err) {
    const failure = describeTransactionError(value.err);
    throw new ApiError(
      "PROGRAM_ERROR",
      failure.name ? `simulation failed: ${failure.name}` : "simulation failed",
      409,
      { ...failure, err: value.err, logs: logs.slice(-12) },
    );
  }
  return { unitsConsumed: BigInt(value.unitsConsumed ?? 0n), logs };
}

/** Measures compute units with a generous limit; returns ceil(units × 1.3) for SetComputeUnitLimit (plan 2). */
export async function measureComputeUnitLimit(
  rpc: ServerRpc,
  feePayer: KeyPairSigner,
  instructions: readonly Instruction[],
  microLamports: bigint,
): Promise<number> {
  const probe = [...computeBudgetInstructions(SIMULATION_CU_LIMIT, microLamports), ...instructions];
  const { unitsConsumed } = await simulateServerTransaction(rpc, feePayer, probe);
  return Number((unitsConsumed * 13n + 9n) / 10n);
}

/**
 * Simulates, signs with every signer in the instructions plus the fee payer,
 * sends and waits for confirmation (polling once a second; public devnet limits).
 */
export async function sendServerTransaction(
  rpc: ServerRpc,
  feePayer: KeyPairSigner,
  instructions: readonly Instruction[],
): Promise<Signature> {
  await simulateServerTransaction(rpc, feePayer, instructions);
  const signed = await signTransactionMessageWithSigners(await message(rpc, feePayer, instructions));
  const signature = getSignatureFromTransaction(signed);
  await rpc
    .sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64",
      skipPreflight: true, // just simulated
      maxRetries: 3n,
    })
    .send();
  await confirmSignature(rpc, signature);
  return signature;
}

/** Polls until the signature is confirmed; a failed transaction becomes ApiError TRANSACTION_FAILED. */
export async function confirmSignature(rpc: ServerRpc, signature: Signature): Promise<void> {
  const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const { value } = await rpc.getSignatureStatuses([signature]).send();
    const status = value[0];
    if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
      if (status.err) {
        const failure = describeTransactionError(status.err);
        throw new ApiError("TRANSACTION_FAILED", failure.name ?? "transaction failed", 409, {
          ...failure,
          signature,
          err: status.err,
        });
      }
      return;
    }
    await new Promise((r) => setTimeout(r, CONFIRM_POLL_MS));
  }
  throw new ApiError("NOT_CONFIRMED", `transaction ${signature} was not confirmed in time`, 504, { signature });
}
