import { readFileSync } from "node:fs";
import { base58Encode, CENT, W, type SolverInput, type SolverInvoice, type SolverResult } from "../src/index.ts";

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randInt(r: () => number, lo: number, hi: number): number {
  return lo + Math.floor(r() * (hi - lo + 1));
}

/** A fake but well-formed 32-byte Solana address. */
export function fakeAddress(r: () => number): string {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = randInt(r, 0, 255);
  return base58Encode(bytes);
}

export const EUR = 1_000_000n;

export interface DemoInvoice {
  id: number;
  debtor: string;
  creditor: string;
  amount_eur: number;
  days_overdue: number;
}
export interface DemoRound {
  budgets_eur: Record<string, number>;
  x_eur: number[];
  closed_eur: number;
  cash_used_eur: number;
  claims_eur: Record<string, number>;
  invoices_touched: number;
  vault_in_eur?: number;
  vault_out_eur?: number;
}
export interface Demo {
  members: string[];
  invoices: DemoInvoice[];
  W: number;
  round1: DemoRound;
  round2: DemoRound;
  total_closed_eur: number;
  slider_single_round_from_scratch: { budget_pct: number; closed_eur: number; cash_eur: number }[];
}

export function loadDemo(): Demo {
  const url = new URL("../../../reference-models/demo_expected.json", import.meta.url);
  return JSON.parse(readFileSync(url, "utf8")) as Demo;
}

/**
 * Independent optimality certificate: a feasible circulation is minimum-cost iff its
 * residual graph has no negative cycle. Rebuilds the residual graph from the result
 * alone (canonical vault flows: kin = max(-net, 0), kout = max(net, 0)) and runs
 * Floyd-Warshall. Shares no code with the solver's Bellman-Ford.
 */
export function hasNegativeResidualCycle(
  members: string[],
  invoices: SolverInvoice[],
  budgets: Record<string, bigint>,
  result: SolverResult,
): boolean {
  const n = members.length + 1;
  const K = members.length;
  const id = new Map(members.map((m, i) => [m, i]));
  const INF = Number.POSITIVE_INFINITY;
  const d: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : INF)));
  const add = (u: number, v: number, c: number) => {
    if (c < d[u]![v]!) d[u]![v] = c;
  };
  const xOf = new Map(result.fills.map((f) => [f.invoice, f.x]));
  for (const inv of invoices) {
    const u = id.get(inv.debtor)!;
    const v = id.get(inv.seller)!;
    const x = xOf.get(inv.address) ?? 0n;
    const c = W + inv.daysOverdue;
    if (x < inv.outstanding) add(u, v, -c);
    if (x > 0n) add(v, u, c);
  }
  for (const m of members) {
    const i = id.get(m)!;
    const net = result.nets[m] ?? 0n;
    const kin = net < 0n ? -net : 0n;
    const budCents = ((budgets[m] ?? 0n) / CENT) * CENT;
    if (kin < budCents) add(K, i, 0);
    if (kin > 0n) add(i, K, 0);
    add(i, K, 0); // unbounded payout edge
    if (net > 0n) add(K, i, 0);
  }
  for (let k = 0; k < n; k++)
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const via = d[i]![k]! + d[k]![j]!;
        if (via < d[i]![j]!) d[i]![j] = via;
      }
  for (let i = 0; i < n; i++) if (d[i]![i]! < 0) return true;
  return false;
}

/** A random small cluster for property tests and the LP cross-check. */
export function randomCase(seed: number): SolverInput {
  const r = rng(seed);
  const nm = randInt(r, 2, 6);
  const members = Array.from({ length: nm }, () => fakeAddress(r));
  const ni = randInt(r, 1, 10);
  const invoices = Array.from({ length: ni }, () => {
    const d = randInt(r, 0, nm - 1);
    let s = randInt(r, 0, nm - 2);
    if (s >= d) s++;
    return {
      address: fakeAddress(r),
      debtor: members[d]!,
      seller: members[s]!,
      outstanding: BigInt(randInt(r, 1, 50_000)) * CENT,
      daysOverdue: randInt(r, 0, 60),
    };
  });
  const budgets: Record<string, bigint> = {};
  for (const m of members) {
    // Mostly zero or cent multiples; sometimes a non-cent budget to exercise flooring.
    const k = r();
    budgets[m] = k < 0.4 ? 0n : k < 0.9 ? BigInt(randInt(r, 0, 20_000)) * CENT : BigInt(randInt(r, 0, 200_000_000));
  }
  return { members, invoices, budgets, maxInvoices: Infinity };
}

