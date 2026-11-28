// Relayed transactions from the browser: member keys sign, the relayer is fee payer and signs last
// on the server after its policy and a simulation (plan sections 6a, 6b).

import type { MessageKey, MessageValue } from "../i18n.ts";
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
import { ApiError, programErrorName, relayAttackOnServer, relayOnServer } from "./api.ts";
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
export const CONFIRM_TIMEOUT_MS = 45_000;
export async function waitConfirmed(rpc: BrowserRpc, signature: string, timeoutMs = CONFIRM_TIMEOUT_MS): Promise<void> {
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
  throw new ApiError(504, "TIMEOUT", `Devnet did not confirm the transaction within ${Math.round(timeoutMs / 1000)} s. It may still land.`, null);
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

/**
 * An attack transaction (Fraud desk): the relayer simulates it first. A program refusal comes back by its SPEC name;
 * with `record` the rejected transaction is also sent (fee only) and its signature returned once it has landed.
 * A transaction the program would accept is not an attack: that is reported as an error, never as a result.
 */
export async function relayAttack(
  ctx: TxContext,
  instructions: readonly Instruction[],
  record: boolean,
): Promise<{ error: string; signature: string | null }> {
  const { value: blockhash } = await ctx.rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(ctx.relayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const tx = await partiallySignTransactionMessageWithSigners(message);
  const wire = getBase64EncodedWireTransaction(tx);
  try {
    const sent = await relayAttackOnServer(wire, record);
    if (!sent.recordedFailure) throw new Error("The program accepted this transaction, so it is not an attack.");
    await waitLanded(ctx.rpc, sent.signature);
    return { error: sent.recordedFailure.name, signature: sent.signature };
  } catch (e) {
    if (e instanceof ApiError && e.programError !== null) return { error: e.programError, signature: null };
    throw e;
  }
}

/** Waits until a transaction, failed or not, is visible on chain (the Explorer link then works). */
async function waitLanded(rpc: BrowserRpc, signature: string, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const { value } = await rpc.getSignatureStatuses([signature as Signature]).send();
    const status = value[0];
    if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) return;
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** A transaction the server built and signed (as operator): add the member's key, relay it. */
export async function signAndRelay(ctx: TxContext, serverBuiltBase64: string, signer: KeyPairSigner): Promise<string> {
  const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(serverBuiltBase64)));
  const signed = await partiallySignTransaction([signer.keyPair], tx);
  const { signature } = await relayOnServer(getBase64EncodedWireTransaction(signed));
  await waitConfirmed(ctx.rpc, signature);
  return signature;
}

export type UiErrorKind = "program" | "timeout" | "relayer" | "busy" | "network" | "other";

export interface UiError {
  text: string;
  localized?: { key: MessageKey; values: MessageValue[] };
  /** The program itself refused (shown with a REJECTED stamp and its SPEC name). */
  program: boolean;
  /** What went wrong, for the screens that offer "Try again" (timeouts, a busy server, a dropped connection). */
  kind?: UiErrorKind;
  /** True when the same action may simply be tried again. */
  retryable?: boolean;
}

/** The relayer cannot pay: its balance is below the floor, or a simulation says the fee payer has no funds. */
// Narrow on purpose: an SPL token's own "insufficient funds" is a member's problem, not the relayer's.
const OUT_OF_SOL = /RELAYER_LOW_BALANCE|InsufficientFundsFor(Fee|Rent)|"err":"AccountNotFound"|Transfer: insufficient lamports|found no record of a prior credit/i;

export const RELAYER_EMPTY_TEXT =
  "The demo relayer is out of devnet SOL, so no transaction can be sent right now. The sandbox is read-only until it is refilled. Nothing was changed.";

/** For screens: what happened, in words a juror can act on, and whether trying again can help. */
export function toUiError(e: unknown): UiError {
  if (e instanceof ApiError) {
    if (e.programError !== null) return { text: e.programError, program: true, kind: "program", retryable: false };
    if (e.code === "RELAYER_LOW_BALANCE" || OUT_OF_SOL.test(`${e.message} ${e.detail}`)) {
      return { text: RELAYER_EMPTY_TEXT, program: false, kind: "relayer", retryable: false };
    }
    if (e.code === "TIMEOUT") {
      return { text: `${e.message} Nothing was lost.`, program: false, kind: "timeout", retryable: true };
    }
    if (e.code === "RATE_LIMITED") {
      return { text: "Too many requests in a short time. Wait a few seconds and try again.", program: false, kind: "busy", retryable: true };
    }
    if (e.code === "NETWORK") {
      return { text: "The server did not answer. Check the connection and try again.", program: false, kind: "network", retryable: true };
    }
    if (e.status >= 500) return { text: e.message, program: false, kind: "other", retryable: true };
    return { text: e.display, program: false, kind: "other", retryable: false };
  }
  return { text: e instanceof Error ? e.message : String(e), program: false, kind: "other", retryable: false };
}

/** Error text for the screens: the program's name when the program refused, else the message. */
export function describeError(e: unknown): string {
  return toUiError(e).text;
}

export { programErrorName };
