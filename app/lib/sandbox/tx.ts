// Relayed transactions from the browser: member keys sign, the relayer is fee payer and signs last
// on the server after its policy and a simulation (plan sections 6a, 6b).

import {
  appendTransactionMessageInstructions,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  partiallySignTransaction,
  partiallySignTransactionMessageWithSigners,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type NoopSigner,
  type Signature,
} from "@solana/kit";
import { customErrorCode, unknotErrorName } from "@unknot/client";
import { ApiError, programErrorName, relayOnServer } from "./api.ts";
import type { BrowserRpc } from "./chain.ts";

export interface TxContext {
  rpc: BrowserRpc;
  /** One shared object: kit refuses two different signer objects for one address. */
  relayer: NoopSigner;
}

export function makeTxContext(rpc: BrowserRpc, relayerAddress: Address): TxContext {
  return { rpc, relayer: createNoopSigner(relayerAddress) };
}

/** Polls getSignatureStatuses (through the proxy) until `confirmed`; a failed transaction throws with the program error name. */
export async function waitConfirmed(rpc: BrowserRpc, signature: string, timeoutMs = 45_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const { value } = await rpc.getSignatureStatuses([signature as Signature]).send();
    const status = value[0];
    if (status?.err) {
      const code = customErrorCode(status.err);
      const name = code === null ? null : unknotErrorName(code);
      throw new ApiError(422, "SEND_FAILED", name ? `Transaction failed: ${name}` : "Transaction failed on chain.", name);
    }
    if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new ApiError(504, "TIMEOUT", "The transaction was not confirmed in time.", null);
}

/** Signs with the keys embedded in the instructions, has the relayer co-sign and send, waits for confirmation. */
export async function sendRelayed(ctx: TxContext, instructions: readonly Instruction[]): Promise<string> {
  const { value: blockhash } = await ctx.rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(ctx.relayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const tx = await partiallySignTransactionMessageWithSigners(message);
  const { signature } = await relayOnServer(getBase64EncodedWireTransaction(tx));
  await waitConfirmed(ctx.rpc, signature);
  return signature;
}

/** A transaction the server built and signed (as operator): add the member's key, relay it. */
export async function signAndRelay(ctx: TxContext, serverBuiltBase64: string, signer: KeyPairSigner): Promise<string> {
  const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(serverBuiltBase64)));
  const signed = await partiallySignTransaction([signer.keyPair], tx);
  const { signature } = await relayOnServer(getBase64EncodedWireTransaction(signed));
  await waitConfirmed(ctx.rpc, signature);
  return signature;
}

/** Error text for the screens: the program's name when the program refused, else the message. */
export function describeError(e: unknown): string {
  if (e instanceof ApiError) return e.display;
  return e instanceof Error ? e.message : String(e);
}

export interface UiError {
  text: string;
  program: boolean;
}

/** For screens: `program` is true when the program itself refused (shown with a REJECTED stamp and its SPEC name). */
export function toUiError(e: unknown): UiError {
  return { text: describeError(e), program: e instanceof ApiError && e.programError !== null };
}

export { programErrorName };
