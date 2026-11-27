// Read-only JSON-RPC proxy for the browser (plan section 6, "RPC adresi ortam değişkeninden gelsin").
// The browser never learns the RPC URL (a private endpoint may carry a key); it talks to
// /api/rpc, which forwards a small allow-list of read methods to SOLANA_RPC_URL.
// Writes go through /api/relay. Server only.

import { UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { BadRequest } from "./http.ts";

export const RPC_METHODS = new Set([
  "getAccountInfo",
  "getMultipleAccounts",
  "getProgramAccounts",
  "getLatestBlockhash",
  "getSignatureStatuses",
  "getSignaturesForAddress",
  "getTransaction",
  "getTokenAccountBalance",
  "getBalance",
  "getSlot",
  "getBlockTime",
  "simulateTransaction",
]);

export interface RpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: unknown[];
}

/** One request object, an allowed method, and getProgramAccounts only for the unknot program. */
export function validateRpcRequest(body: unknown): RpcRequest {
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("send one JSON-RPC request object");
  const b = body as Record<string, unknown>;
  if (b.jsonrpc !== "2.0") throw new BadRequest("jsonrpc must be 2.0");
  if (typeof b.id !== "number" && typeof b.id !== "string") throw new BadRequest("id must be a number or string");
  if (typeof b.method !== "string" || !RPC_METHODS.has(b.method)) throw new BadRequest("method is not available through this proxy");
  if (b.params !== undefined && !Array.isArray(b.params)) throw new BadRequest("params must be an array");
  if (b.method === "getProgramAccounts" && (b.params as unknown[] | undefined)?.[0] !== UNKNOT_PROGRAM_ADDRESS) {
    throw new BadRequest("getProgramAccounts is only available for the unknot program");
  }
  return b as unknown as RpcRequest;
}
