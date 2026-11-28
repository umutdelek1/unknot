// Reads everything the audit needs from chain, through the read-only /api/rpc proxy in the
// browser: the Round, its Cluster, the cluster's Members and Invoices, the round's MemberRounds
// (getProgramAccounts with the mr.round filter), the vault balance, and the unknot events of
// every successful transaction that touched the cluster account (transaction logs).
// Each part that cannot be read stays null, so its checks come out "unknown".
// Relative imports only, so node:test can load this file.

import { getBase64Encoder, type Address, type Rpc, type Signature, type SolanaRpcApi } from "@solana/kit";
import {
  deriveRoundPda,
  deriveVaultAddress,
  fetchInvoices,
  fetchMaybeCluster,
  fetchMaybeRound,
  fetchMemberRounds,
  fetchMembers,
  parseUnknotEvents,
  tokenAccountAmount,
} from "@unknot/client";
import type { AuditData, ChainTx } from "./checks.ts";

export type AuditRpc = Rpc<SolanaRpcApi>;

const SIGNATURE_PAGE = 1_000;
const MAX_PAGES = 20;
/** Parallel getTransaction calls; public devnet limits are tight. */
const TX_CONCURRENCY = 4;

export class RoundNotFound extends Error {}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function pool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Every successful transaction that touched `cluster`, in chronological order, with its unknot events.
 * Throws when any transaction cannot be read: an incomplete history must not look complete.
 */
export async function readClusterHistory(rpc: AuditRpc, cluster: Address): Promise<ChainTx[]> {
  const signatures: { signature: Signature; err: unknown }[] = [];
  let before: Signature | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await rpc.getSignaturesForAddress(cluster, { limit: SIGNATURE_PAGE, before, commitment: "confirmed" }).send();
    signatures.push(...res);
    if (res.length < SIGNATURE_PAGE) break;
    if (page === MAX_PAGES - 1) throw new Error("the cluster has more transactions than the audit reads");
    before = res[res.length - 1]!.signature;
  }
  const ok = signatures.filter((s) => s.err === null).reverse();
  const txs = await pool(ok, TX_CONCURRENCY, async ({ signature }): Promise<ChainTx | null> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const tx = await rpc.getTransaction(signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send();
      if (tx) {
        if (tx.meta?.err) return null;
        // The runtime drops log lines past its limit; events may be missing, so the history cannot be trusted
        // complete (security review 2, M-2): unknown, not a verdict.
        if (tx.meta?.logMessages?.some((l) => l.startsWith("Log truncated"))) throw new Error(`transaction ${signature} has truncated logs`);
        const events = parseUnknotEvents(tx.meta?.logMessages);
        return { signature, slot: tx.slot, blockTime: tx.blockTime === null ? null : Number(tx.blockTime), events };
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`transaction ${signature} could not be read`);
  });
  return txs.filter((t): t is ChainTx => t !== null && t.events.length > 0);
}

/** Round address from (cluster, round number). */
export async function roundAddressOf(cluster: Address, roundNo: bigint): Promise<Address> {
  return (await deriveRoundPda(cluster, roundNo))[0];
}

export async function readAudit(rpc: AuditRpc, roundAddress: Address): Promise<AuditData> {
  const data: AuditData = {
    roundAddress,
    round: null,
    cluster: null,
    members: null,
    memberRounds: null,
    invoices: null,
    history: null,
    vault: null,
    errors: [],
  };
  try {
    const r = await fetchMaybeRound(rpc, roundAddress, { commitment: "confirmed" });
    if (!r.exists) {
      data.errors.push("No round account exists at this address.");
      return data;
    }
    data.round = { address: roundAddress, data: r.data };
  } catch (e) {
    data.errors.push(`The round account could not be read: ${message(e)}`);
    return data;
  }
  const clusterAddress = data.round.data.cluster;

  const part = async <T>(what: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      data.errors.push(`${what} could not be read: ${message(e)}`);
      return null;
    }
  };

  const [cluster, members, memberRounds, invoices, history] = await Promise.all([
    part("The cluster account", async () => {
      const c = await fetchMaybeCluster(rpc, clusterAddress, { commitment: "confirmed" });
      if (!c.exists) throw new Error("it does not exist");
      return { address: clusterAddress, data: c.data };
    }),
    part("The members", () => fetchMembers(rpc, clusterAddress)),
    part("The MemberRound accounts", () => fetchMemberRounds(rpc, roundAddress)),
    part("The invoices", () => fetchInvoices(rpc, clusterAddress)),
    part("The transaction history", () => readClusterHistory(rpc, clusterAddress)),
  ]);
  Object.assign(data, { cluster, members, memberRounds, invoices, history });

  if (cluster) {
    const vault = await deriveVaultAddress(roundAddress, cluster.data.mint, cluster.data.tokenProgram);
    const amount = await part("The vault balance", async () => {
      const { value } = await rpc.getAccountInfo(vault, { encoding: "base64", commitment: "confirmed" }).send();
      if (!value) throw new Error("the vault account does not exist");
      return tokenAccountAmount(new Uint8Array(getBase64Encoder().encode(value.data[0])));
    });
    data.vault = { address: vault, amount };
  }
  return data;
}
