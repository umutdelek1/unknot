// Browser → server calls. Errors carry the Anchor error name (SPEC "Hata kodları") when the
// program refused something, so the screens can show it by name.

import type { Address } from "@solana/kit";
import { customErrorCode, unknotErrorName } from "@unknot/client";

export interface SandboxConfig {
  program: Address;
  /** Fee payer of every relayed transaction. */
  relayer: Address;
  mint: Address;
  network: "devnet" | "localnet";
  /** The relayer's SOL balance in lamports (decimal string), read from chain; null when it could not be read. */
  relayerLamports: string | null;
  /** The relayer holds less than /api/relay's floor: transactions are refused until it is refilled. */
  relayerLow: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** SPEC error name (e.g. "BudgetDeficit", "DuplicateInvoice") when the program refused the transaction. */
  readonly programError: string | null;
  /** Raw server detail (simulation error and logs, as text) for classification only; never shown as is. */
  readonly detail: string;
  constructor(status: number, code: string, message: string, programError: string | null, detail = "") {
    super(message);
    this.detail = detail;
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.programError = programError;
  }
  /** What the screen prints: the program's name for a rejection, the message otherwise. */
  get display(): string {
    return this.programError ?? this.message;
  }
}

/**
 * Custom error code of a transaction error as it arrives over JSON: the server prints bigints as decimal strings,
 * so `{ Custom: "0" }` is as valid as `{ Custom: 0 }`.
 */
export function jsonErrorCode(err: unknown): number | null {
  const direct = customErrorCode(err);
  if (direct !== null) return direct;
  if (typeof err !== "object" || err === null || !("InstructionError" in err)) return null;
  const ie = (err as { InstructionError: unknown }).InstructionError;
  const detail = Array.isArray(ie) ? (ie[1] as unknown) : null;
  const c = typeof detail === "object" && detail !== null && "Custom" in detail ? (detail as { Custom: unknown }).Custom : null;
  return typeof c === "string" && /^\d+$/.test(c) ? Number(c) : null;
}

/** System Program "already in use" (a second create_invoice with the same number) is shown as DuplicateInvoice. */
export function programErrorName(details: { err?: unknown; logs?: readonly string[] | null; error?: unknown } | undefined): string | null {
  if (!details) return null;
  const code = jsonErrorCode(details.err);
  if (code !== null) {
    const name = unknotErrorName(code);
    if (name) return name;
    if (code === 0 && details.logs?.some((l) => /already in use/i.test(l))) return "DuplicateInvoice";
  }
  return typeof details.error === "string" && /^[A-Z][a-z]+(?:[A-Z][a-z]+)*$/.test(details.error) ? details.error : null;
}

/** A server call that has not answered after this long is given up (devnet can be slow, but not that slow). */
export const CALL_TIMEOUT_MS = 60_000;

async function call<T>(method: "GET" | "POST", path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  let text: string;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), CALL_TIMEOUT_MS);
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: abort.signal,
    });
    text = await res.text();
  } catch {
    if (abort.signal.aborted) {
      throw new ApiError(0, "TIMEOUT", `The server did not answer within ${CALL_TIMEOUT_MS / 1000} s.`, null);
    }
    throw new ApiError(0, "NETWORK", "The server did not answer.", null);
  } finally {
    clearTimeout(timer);
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // not JSON: reported below
  }
  if (!res.ok) {
    const b = (parsed ?? {}) as { error?: string; message?: string; details?: { err?: unknown; logs?: string[] | null; error?: unknown }; logs?: string[] };
    const programError = programErrorName(b.details ?? { error: b.error, logs: b.logs });
    const detail = JSON.stringify({ err: b.details?.err ?? null, logs: b.details?.logs ?? b.logs ?? null }).slice(0, 4_000);
    throw new ApiError(res.status, b.error ?? "HTTP_ERROR", b.message ?? `Request failed (${res.status}).`, programError, detail);
  }
  return parsed as T;
}

export const getConfig = () => call<SandboxConfig>("GET", "/api/sandbox/config");

export interface CreatedCluster {
  cluster: Address;
  signature: string;
  token: string;
}
export const createClusterOnServer = () => call<CreatedCluster>("POST", "/api/sandbox/cluster", {});

export const TOKEN_HEADER = "x-cluster-token";

export interface MemberRequest {
  cluster: Address;
  admin: Address;
  opsKey: Address;
  name: string;
  vat: string;
}
export const addMemberOnServer = (token: string, req: MemberRequest) =>
  call<{ transaction: string; member: Address }>("POST", "/api/operator/add-member", req, { [TOKEN_HEADER]: token });

export const openRoundOnServer = (token: string, cluster: Address) =>
  call<{ signature: string; round: Address; roundId: string }>("POST", "/api/operator/open-round", { cluster }, { [TOKEN_HEADER]: token });

export interface FundResult {
  round: string;
  total: string;
  minted: { member: Address; opsKey: Address; account: Address; amount: string; signature: string }[];
}
/** tEURC faucet for the next round: `budgets` maps member address → base units (decimal string). */
export const fundOnServer = (token: string, cluster: Address, budgets: Record<string, string>) =>
  call<FundResult>("POST", "/api/sandbox/fund", { cluster, budgets }, { [TOKEN_HEADER]: token });

export const settleOnServer = (round: Address) =>
  call<{ signature: string; closed: string; cashUsed: string }>("POST", "/api/solver/settle", { round });

export const relayOnServer = (transaction: string) => call<{ signature: string }>("POST", "/api/relay", { transaction });

/** The two "solver key stolen" attacks of the Fraud desk; the server builds and simulates them (record: also sends the rejected one). */
export interface AttackReply {
  scenario: "overbudget" | "ineligible";
  /** SPEC name of the program error. */
  error: string;
  logs: string[];
  /** Explorer signature of the recorded rejected transaction; null when only simulated. */
  signature: string | null;
}
export const attackOnServer = (token: string, req: { cluster: Address; round: Address; scenario: AttackReply["scenario"]; record: boolean }) =>
  call<AttackReply>("POST", "/api/attack", req, { [TOKEN_HEADER]: token });

/** /api/relay with the attack flag (plan 6a-5): an expected program failure is recorded on chain. */
export const relayAttackOnServer = (transaction: string, attack: boolean) =>
  call<{ signature: string; recordedFailure?: { name: string; code: number; instruction: number } }>("POST", "/api/relay", { transaction, attack });
