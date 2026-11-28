// Per-browser notes that are not on chain: which invoice number belongs to an inv_key (the chain keeps
// only the hash), the free-text names a file carried, and the transaction signatures this browser sent
// (for the Explorer links). Losing them loses labels and links, never state: everything else is read
// from chain. localStorage may be missing or throw; then the notes live in memory for this page only.

import { useSyncExternalStore } from "react";

const KEY = "unknot:sandbox:meta:v1";
const MAX_TXS = 400;

export type TxKind = "cluster" | "member" | "invoice" | "open" | "deposit" | "settle" | "claim" | "abort";

export interface TxNote {
  kind: TxKind;
  /** What it concerns: round id, member address, invoice address, … */
  ref: string;
  signature: string;
  /** Chain time when it was confirmed, unix seconds; null when unknown. */
  time: number | null;
}

export interface InvoiceNote {
  invoiceNo: string;
  /** Names as the file wrote them (unverified). */
  fileSeller: string | null;
  fileBuyer: string | null;
}

export interface Meta {
  cluster: string;
  /** Keyed by invoice address. */
  invoices: Record<string, InvoiceNote>;
  txs: TxNote[];
}

let current: Meta | null | undefined; // undefined = not read from storage yet
const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function load(): Meta | null {
  try {
    const raw = storage()?.getItem(KEY);
    if (!raw) return null;
    const m = JSON.parse(raw) as Meta;
    return typeof m?.cluster === "string" && Array.isArray(m.txs) && typeof m.invoices === "object" ? m : null;
  } catch {
    return null;
  }
}

function set(next: Meta | null, store: Pick<Storage, "setItem" | "removeItem"> | null = storage()): void {
  current = next;
  try {
    if (next) store?.setItem(KEY, JSON.stringify(next));
    else store?.removeItem(KEY);
  } catch {
    // quota or blocked storage: keep going from memory
  }
  listeners.forEach((l) => l());
}

export function readMeta(cluster: string | null): Meta | null {
  if (current === undefined) current = load();
  return current && cluster && current.cluster === cluster ? current : null;
}

function ensure(cluster: string): Meta {
  return readMeta(cluster) ?? { cluster, invoices: {}, txs: [] };
}

export function recordTx(cluster: string, note: TxNote): void {
  const m = ensure(cluster);
  if (m.txs.some((t) => t.signature === note.signature)) return;
  set({ ...m, txs: [...m.txs, note].slice(-MAX_TXS) });
}

export function noteInvoice(cluster: string, invoiceAddress: string, note: InvoiceNote): void {
  const m = ensure(cluster);
  set({ ...m, invoices: { ...m.invoices, [invoiceAddress]: note } });
}

export function clearMeta(store: Pick<Storage, "setItem" | "removeItem"> | null = storage()): void {
  set(null, store);
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Notes for one cluster; null on the server, before hydration and for another cluster. */
export function useMeta(cluster: string | null): Meta | null {
  return useSyncExternalStore(
    subscribe,
    () => readMeta(cluster),
    () => null,
  );
}

/** The latest signature of a kind (and reference, when given). */
export function findTx(meta: Meta | null, kind: TxKind, ref?: string): TxNote | null {
  if (!meta) return null;
  for (let i = meta.txs.length - 1; i >= 0; i--) {
    const t = meta.txs[i]!;
    if (t.kind === kind && (ref === undefined || t.ref === ref)) return t;
  }
  return null;
}
