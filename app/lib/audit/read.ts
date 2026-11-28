// Reads the audit accounts, vault balance and transaction logs from the selected RPC.
// Round events use the round address. Invoice history is only needed to rerun the solver.
// Each part that cannot be read stays unknown.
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
  UNKNOT_PROGRAM_ADDRESS,
  type Invoice,
  type Keyed,
} from "@unknot/client";
import { english, isMessageKey, type Translate, type MessageKey } from "../i18n.ts";
import { flatten, outstandingAtRound, type AuditData, type ChainTx, type LocatedEvent } from "./checks.ts";

export type AuditRpc = Rpc<SolanaRpcApi>;

const SIGNATURE_PAGE = 1_000;
const MAX_PAGES = 20;
/** Parallel getTransaction calls; public devnet limits are tight. */
const TX_CONCURRENCY = 4;

function message(e: unknown, t: Translate): string {
  const detail = e instanceof Error ? e.message : String(e);
  if (t === english) return detail;
  return isMessageKey(detail) ? t(detail) : t("Read failed");
}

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

async function waitForTransaction(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, 500);
    function abort() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

/**
 * Successful transactions for an account, in chronological order, with their Unknot events.
 * Throws when relevant logs cannot be read, since missing events can change the verdict.
 */
export async function readAccountHistory(rpc: AuditRpc, account: Address, t: Translate = english, signal?: AbortSignal): Promise<ChainTx[]> {
  const signatures: { signature: Signature; err: unknown }[] = [];
  let before: Signature | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await rpc.getSignaturesForAddress(account, { limit: SIGNATURE_PAGE, before, commitment: "confirmed" }).send();
    signatures.push(...res);
    if (res.length < SIGNATURE_PAGE) break;
    if (page === MAX_PAGES - 1) throw new Error(t("the account has more transactions than the audit reads"));
    before = res[res.length - 1]!.signature;
  }
  const ok = signatures.filter((s) => s.err === null).reverse();
  const txs = await pool(ok, TX_CONCURRENCY, async ({ signature }): Promise<ChainTx | null> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const tx = await rpc.getTransaction(signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send();
      if (tx) {
        if (tx.meta?.err) return null;
        const keys = tx.transaction?.message.accountKeys;
        const loaded = tx.meta?.loadedAddresses;
        if (keys && !keys.includes(UNKNOT_PROGRAM_ADDRESS) &&
            !loaded?.readonly.includes(UNKNOT_PROGRAM_ADDRESS) && !loaded?.writable.includes(UNKNOT_PROGRAM_ADDRESS)) {
          return null;
        }
        if (!tx.meta?.logMessages) throw new Error(t("transaction logs are unavailable"));
        // The runtime drops log lines past its limit; events may be missing, so the history cannot be trusted
        // complete (security review 2, M-2): unknown, not a verdict.
        if (tx.meta.logMessages.some((l) => l.startsWith("Log truncated"))) throw new Error(t("transaction {0} has truncated logs", signature));
        const events = parseUnknotEvents(tx.meta.logMessages);
        return { signature, slot: tx.slot, blockTime: tx.blockTime === null ? null : Number(tx.blockTime), events };
      }
      if (attempt < 2) await waitForTransaction(signal);
    }
    throw new Error(t("transaction {0} could not be read", signature));
  });
  return txs.filter((t): t is ChainTx => t !== null && t.events.length > 0);
}

/** Rebuilds balances from invoice histories, with cluster ordering needed only for ties. */
export async function readSolverOutstanding(
  rpc: AuditRpc,
  cluster: Address,
  invoices: readonly Keyed<Invoice>[],
  settled: LocatedEvent,
  t: Translate = english,
  signal?: AbortSignal,
): Promise<ReturnType<typeof outstandingAtRound>> {
  let clusterHistory: Promise<LocatedEvent[]> | undefined;
  const balances = await pool(invoices, 2, async (invoice) => {
    if (invoice.data.amount === invoice.data.outstanding) return outstandingAtRound([invoice], [], 0, t);
    const history = await readAccountHistory(rpc, invoice.address, t, signal);
    let located = flatten(history);
    const isSettlement = ({ tx, event }: LocatedEvent) => tx.signature === settled.tx.signature &&
      event.name === "RoundSettled" && settled.event.name === "RoundSettled" && event.data.round === settled.event.data.round;
    let settleIndex = located.findIndex(isSettlement);
    if (settleIndex < 0) {
      // A settlement that did not touch this invoice won't be indexed under its address.
      // A reduction or other settlement in the same slot needs the cluster's transaction ordering.
      if (located.some(({ tx }) => tx.slot === settled.tx.slot)) {
        clusterHistory ??= readAccountHistory(rpc, cluster, t, signal).then(flatten);
        located = await clusterHistory;
        settleIndex = located.findIndex(isSettlement);
        if (settleIndex < 0) return { reason: t("The settlement is missing from the cluster's transaction history.") };
      } else {
        settleIndex = located.findIndex(({ tx }) => tx.slot > settled.tx.slot);
        if (settleIndex < 0) settleIndex = located.length;
        // Insert the target event so a reduction immediately after it is counted as later.
        located.splice(settleIndex, 0, settled);
        located = located.map((event, index) => ({ ...event, index }));
      }
    }
    return outstandingAtRound([invoice], located, settleIndex, t);
  });
  const outstanding = new Map<Address, bigint>();
  for (const balance of balances) {
    if ("reason" in balance) return balance;
    for (const [address, value] of balance.outstanding) outstanding.set(address, value);
  }
  return { outstanding };
}

/** Round address from (cluster, round number). */
export async function roundAddressOf(cluster: Address, roundNo: bigint): Promise<Address> {
  return (await deriveRoundPda(cluster, roundNo))[0];
}

export async function readAudit(
  rpc: AuditRpc,
  roundAddress: Address,
  throwOnRoundReadError = false,
  t: Translate = english,
  signal?: AbortSignal,
): Promise<AuditData> {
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
      data.errors.push(t("No round account exists at this address."));
      return data;
    }
    data.round = { address: roundAddress, data: r.data };
  } catch (e) {
    if (throwOnRoundReadError || signal?.aborted) throw e;
    data.errors.push(t("The round account could not be read: {0}", message(e, t)));
    return data;
  }
  const clusterAddress = data.round.data.cluster;

  const part = async <T>(what: MessageKey, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      signal?.throwIfAborted();
      data.errors.push(t("{0} could not be read: {1}", t(what), message(e, t)));
      return null;
    }
  };

  const [cluster, members, memberRounds, invoices, history] = await Promise.all([
    part("The cluster account", async () => {
      const c = await fetchMaybeCluster(rpc, clusterAddress, { commitment: "confirmed" });
      if (!c.exists) throw new Error(t("it does not exist"));
      return { address: clusterAddress, data: c.data };
    }),
    part("The members", () => fetchMembers(rpc, clusterAddress)),
    part("The MemberRound accounts", () => fetchMemberRounds(rpc, roundAddress)),
    part("The invoices", () => fetchInvoices(rpc, clusterAddress)),
    part("The round transaction history", () => readAccountHistory(rpc, roundAddress, t, signal)),
  ]);
  Object.assign(data, { cluster, members, memberRounds, invoices, history });

  const settled = history && flatten(history).find(({ event }) =>
    event.name === "RoundSettled" && event.data.round === roundAddress);
  if (invoices && settled) {
    data.solverOutstanding = await part("The invoice transaction history", () =>
      readSolverOutstanding(rpc, clusterAddress, invoices, settled, t, signal))
      ?? { reason: t("The invoice transaction history could not be read.") };
  }

  if (cluster) {
    const vault = await deriveVaultAddress(roundAddress, cluster.data.mint, cluster.data.tokenProgram);
    const amount = await part("The vault balance", async () => {
      const { value } = await rpc.getAccountInfo(vault, { encoding: "base64", commitment: "confirmed" }).send();
      if (!value) throw new Error(t("the vault account does not exist"));
      return tokenAccountAmount(new Uint8Array(getBase64Encoder().encode(value.data[0])));
    });
    data.vault = { address: vault, amount };
  }
  return data;
}
