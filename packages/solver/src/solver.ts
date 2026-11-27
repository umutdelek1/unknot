// Unknot solver: deterministic multilateral set-off with an optional cash budget.
//
// Model (docs/SPEC.md, "Çözücü ve demo verisi"):
//   - Every invoice is an edge debtor -> seller with capacity = outstanding and
//     cost -(W + daysOverdue) per cent, W = 10_000.
//   - A vault node K has an edge K -> m with capacity = budget(m) and an edge
//     m -> K with unbounded capacity, both cost 0.
//   - Every circulation in this graph is a valid set-off. We find a minimum-cost
//     circulation with Klein's negative-cycle canceling: find a negative cycle in
//     the residual graph with Bellman-Ford, push the bottleneck, repeat.
//
// Because W outweighs any age difference, the single objective closes the most
// debt first and prefers older invoices among equal closings. All quantities are
// integers in cents, so the result is integral, Σnet = 0 and net >= -budget hold
// exactly, and no rounding is needed.
//
// Determinism: members and invoices are processed in ascending order of their
// account address bytes (the order the program uses for remaining_accounts), so
// the same input always yields the same output, including ties.

import { compareAddresses } from "./base58.ts";

/** Token base units per euro cent (6 decimals, like EURC). */
export const CENT = 10_000n;
/** Weight that makes one extra closed cent worth more than any age difference. */
export const W = 10_000;
/** Largest number of invoices one settle_round transaction carries. */
export const MAX_INVOICES_PER_ROUND = 6;

export type Address = string;

export interface SolverInvoice {
  /** Invoice account address (base58). */
  address: Address;
  /** Debtor Member account address (base58). */
  debtor: Address;
  /** Seller (creditor) Member account address (base58). */
  seller: Address;
  /** Outstanding amount in 6-decimal base units; must be a multiple of CENT. */
  outstanding: bigint;
  /** Whole days since the due date at the round's cutoff; integer >= 0. */
  daysOverdue: number;
}

export interface SolverInput {
  /** Member account addresses taking part in the round (those with a MemberRound). */
  members: Address[];
  /**
   * Invoices eligible for this round. The caller filters: status Accepted,
   * accepted_at + delay <= cutoff, due_ts <= cutoff, both parties in `members`.
   */
  invoices: SolverInvoice[];
  /** Budget per member in 6-decimal base units; missing members count as 0. */
  budgets?: Record<Address, bigint>;
  /** Maximum invoices in the result (default 6, the single-transaction limit). */
  maxInvoices?: number;
  /**
   * What to do when the optimum touches more than `maxInvoices` invoices:
   * "error" (default) throws TooManyInvoicesError; "oldest-first" keeps the
   * `maxInvoices` most overdue invoices of that optimum and solves again on them.
   */
  limitMode?: "error" | "oldest-first";
}

export interface Fill {
  invoice: Address;
  /** Amount set off on this invoice, 6-decimal base units, > 0. */
  x: bigint;
}

export interface SolverResult {
  /** Invoices with x > 0, ascending by address bytes. */
  fills: Fill[];
  /** Net change per member (received as seller minus paid as debtor), base units. */
  nets: Record<Address, bigint>;
  /** Σx: debt closed, base units. */
  closed: bigint;
  /** Σ max(net, 0): cash that actually moves through the vault, base units. */
  cashUsed: bigint;
  /** Σ (W + days) * x / CENT: the maximized objective (higher is better). */
  objective: bigint;
}

export class TooManyInvoicesError extends Error {
  readonly touched: number;
  readonly limit: number;
  constructor(touched: number, limit: number) {
    super(`optimal set-off touches ${touched} invoices; limit is ${limit}`);
    this.name = "TooManyInvoicesError";
    this.touched = touched;
    this.limit = limit;
  }
}

export class SolverInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SolverInputError";
  }
}

// ---------------------------------------------------------------------------

interface ResidualEdge {
  from: number;
  to: number;
  cap: bigint; // residual capacity in cents, > 0
  cost: number; // per cent
  apply: (delta: bigint) => void;
}

function validate(input: SolverInput): void {
  const seen = new Set<string>();
  for (const m of input.members) {
    if (seen.has(m)) throw new SolverInputError(`duplicate member ${m}`);
    seen.add(m);
  }
  const invSeen = new Set<string>();
  for (const inv of input.invoices) {
    if (invSeen.has(inv.address)) throw new SolverInputError(`duplicate invoice ${inv.address}`);
    invSeen.add(inv.address);
    if (!seen.has(inv.debtor)) throw new SolverInputError(`invoice ${inv.address}: debtor is not a member`);
    if (!seen.has(inv.seller)) throw new SolverInputError(`invoice ${inv.address}: seller is not a member`);
    if (inv.debtor === inv.seller) throw new SolverInputError(`invoice ${inv.address}: self-invoice`);
    if (inv.outstanding < 0n) throw new SolverInputError(`invoice ${inv.address}: negative outstanding`);
    if (inv.outstanding % CENT !== 0n) throw new SolverInputError(`invoice ${inv.address}: outstanding is not a cent multiple`);
    if (!Number.isSafeInteger(inv.daysOverdue) || inv.daysOverdue < 0) {
      throw new SolverInputError(`invoice ${inv.address}: daysOverdue must be an integer >= 0`);
    }
  }
  for (const [m, b] of Object.entries(input.budgets ?? {})) {
    if (!seen.has(m)) throw new SolverInputError(`budget for unknown member ${m}`);
    if (b < 0n) throw new SolverInputError(`negative budget for ${m}`);
  }
}

/** Core min-cost circulation on a fixed invoice set. Returns x per invoice in cents. */
function cancelCycles(members: Address[], invoices: SolverInvoice[], budgets: Record<Address, bigint>): bigint[] {
  const n = members.length;
  const K = n; // vault node
  const V = n + 1;
  const idx = new Map<Address, number>();
  members.forEach((m, i) => idx.set(m, i));

  const out = invoices.map((inv) => inv.outstanding / CENT);
  // Budgets are floored to whole cents: x and nets stay cent multiples and net >= -budget still holds.
  const bud = members.map((m) => (budgets[m] ?? 0n) / CENT);
  const x = invoices.map(() => 0n);
  const kin = members.map(() => 0n); // flow K -> m (cash paid in from the budget)
  const kout = members.map(() => 0n); // flow m -> K (cash paid out)
  let unbounded = 1n;
  for (const o of out) unbounded += o;
  for (const b of bud) unbounded += b;

  for (;;) {
    // Residual graph in a fixed order: invoices (ascending address), then vault edges (ascending member).
    const edges: ResidualEdge[] = [];
    invoices.forEach((inv, i) => {
      const d = idx.get(inv.debtor) as number;
      const s = idx.get(inv.seller) as number;
      const c = -(W + inv.daysOverdue);
      const fwd = (out[i] as bigint) - (x[i] as bigint);
      if (fwd > 0n) edges.push({ from: d, to: s, cap: fwd, cost: c, apply: (t) => { x[i] = (x[i] as bigint) + t; } });
      if ((x[i] as bigint) > 0n) edges.push({ from: s, to: d, cap: x[i] as bigint, cost: -c, apply: (t) => { x[i] = (x[i] as bigint) - t; } });
    });
    for (let m = 0; m < n; m++) {
      const freeBudget = (bud[m] as bigint) - (kin[m] as bigint);
      if (freeBudget > 0n) edges.push({ from: K, to: m, cap: freeBudget, cost: 0, apply: (t) => { kin[m] = (kin[m] as bigint) + t; } });
      if ((kin[m] as bigint) > 0n) edges.push({ from: m, to: K, cap: kin[m] as bigint, cost: 0, apply: (t) => { kin[m] = (kin[m] as bigint) - t; } });
      edges.push({ from: m, to: K, cap: unbounded, cost: 0, apply: (t) => { kout[m] = (kout[m] as bigint) + t; } });
      if ((kout[m] as bigint) > 0n) edges.push({ from: K, to: m, cap: kout[m] as bigint, cost: 0, apply: (t) => { kout[m] = (kout[m] as bigint) - t; } });
    }

    // Bellman-Ford from a virtual source connected to every node with cost 0.
    const dist = new Array<number>(V).fill(0);
    const pred = new Array<ResidualEdge | undefined>(V).fill(undefined);
    let last = -1;
    for (let pass = 0; pass < V; pass++) {
      last = -1;
      for (const e of edges) {
        const nd = (dist[e.from] as number) + e.cost;
        if (nd < (dist[e.to] as number)) {
          dist[e.to] = nd;
          pred[e.to] = e;
          last = e.to;
        }
      }
      if (last === -1) break;
    }
    if (last === -1) break; // no negative cycle: optimal

    // A relaxation in pass V means a negative cycle; walk back V steps to land on it.
    let v = last;
    for (let k = 0; k < V; k++) v = (pred[v] as ResidualEdge).from;
    const cycle: ResidualEdge[] = [];
    let u = v;
    do {
      const e = pred[u] as ResidualEdge;
      cycle.push(e);
      u = e.from;
    } while (u !== v);

    let delta = cycle[0]!.cap;
    for (const e of cycle) if (e.cap < delta) delta = e.cap;
    for (const e of cycle) e.apply(delta);
  }
  return x;
}

function summarize(members: Address[], invoices: SolverInvoice[], xCents: bigint[]): SolverResult {
  const nets: Record<Address, bigint> = {};
  for (const m of members) nets[m] = 0n;
  const fills: Fill[] = [];
  let closed = 0n;
  let objectiveCents = 0n;
  invoices.forEach((inv, i) => {
    const xc = xCents[i] as bigint;
    if (xc === 0n) return;
    const x = xc * CENT;
    fills.push({ invoice: inv.address, x });
    closed += x;
    objectiveCents += BigInt(W + inv.daysOverdue) * xc;
    nets[inv.seller] = (nets[inv.seller] as bigint) + x;
    nets[inv.debtor] = (nets[inv.debtor] as bigint) - x;
  });
  let cashUsed = 0n;
  for (const m of members) if ((nets[m] as bigint) > 0n) cashUsed += nets[m] as bigint;
  return { fills, nets, closed, cashUsed, objective: objectiveCents };
}

/** Solve one round. Pure and deterministic; runs the same in Node and the browser. */
export function solve(input: SolverInput): SolverResult {
  validate(input);
  const limit = input.maxInvoices ?? MAX_INVOICES_PER_ROUND;
  const mode = input.limitMode ?? "error";
  const members = [...input.members].sort(compareAddresses);
  const budgets = input.budgets ?? {};
  let invoices = input.invoices
    .filter((inv) => inv.outstanding > 0n)
    .sort((a, b) => compareAddresses(a.address, b.address));

  let result = summarize(members, invoices, cancelCycles(members, invoices, budgets));
  if (result.fills.length <= limit) return result;
  if (mode === "error") throw new TooManyInvoicesError(result.fills.length, limit);

  // "oldest-first": keep the most overdue invoices of the optimum, then solve again on them only.
  const touched = new Set(result.fills.map((f) => f.invoice));
  invoices = invoices
    .filter((inv) => touched.has(inv.address))
    .sort((a, b) => b.daysOverdue - a.daysOverdue || compareAddresses(a.address, b.address))
    .slice(0, limit)
    .sort((a, b) => compareAddresses(a.address, b.address));
  result = summarize(members, invoices, cancelCycles(members, invoices, budgets));
  return result;
}
