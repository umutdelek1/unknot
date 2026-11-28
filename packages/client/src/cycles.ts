// Closing cycles of a settlement (plan S17). RoundSettled lists (invoice, x) pairs, not cycles, so the rope graph
// splits the flow into cycles on the client, deterministically.
//
// Model (the same circulation the solver cancels): every invoice is an edge debtor → seller carrying x; a member
// whose net (received as seller − paid as debtor) is positive sends that surplus to the vault node K, a member
// whose net is negative receives it from K. That is a circulation: every node has as much flow in as out.
// It is split into simple cycles by walking from the lowest node, always taking the lowest outgoing edge.
// Nodes are ordered by raw address bytes, K last; edges by (target node, invoice address bytes). The same fills
// therefore always give the same cycles, whatever order they arrive in.

import { compareAddresses } from "@unknot/solver";

/** One (invoice, x) pair of RoundSettled with the invoice's parties. */
export interface CycleFill {
  invoice: string;
  debtor: string;
  seller: string;
  x: bigint;
}

export interface CycleStep {
  invoice: string;
  /** The part of the invoice's x that this cycle closes. */
  amount: bigint;
}

export interface ClosingCycle {
  /** Invoices along the cycle in walk order (debtor → seller → …). The vault leg is not an invoice and is not listed. */
  steps: CycleStep[];
  /** What the cycle closes on every one of its invoices. */
  amount: bigint;
  /** The cycle passes through the vault node: it is closed with cash. */
  viaVault: boolean;
}

const VAULT = "\u0000vault";

interface Edge {
  from: string;
  to: string;
  /** Invoice address, or null for a vault leg. */
  invoice: string | null;
  flow: bigint;
}

export function decomposeCycles(fills: readonly CycleFill[]): ClosingCycle[] {
  const edges: Edge[] = [];
  const net = new Map<string, bigint>();
  const seen = new Set<string>();
  for (const f of fills) {
    if (f.x <= 0n) throw new RangeError(`x of ${f.invoice} must be positive`);
    if (seen.has(f.invoice)) throw new RangeError(`invoice ${f.invoice} listed twice`);
    seen.add(f.invoice);
    edges.push({ from: f.debtor, to: f.seller, invoice: f.invoice, flow: f.x });
    net.set(f.seller, (net.get(f.seller) ?? 0n) + f.x);
    net.set(f.debtor, (net.get(f.debtor) ?? 0n) - f.x);
  }
  let sum = 0n;
  for (const [member, n] of net) {
    sum += n;
    if (n > 0n) edges.push({ from: member, to: VAULT, invoice: null, flow: n });
    else if (n < 0n) edges.push({ from: VAULT, to: member, invoice: null, flow: -n });
  }
  if (sum !== 0n) throw new RangeError("net positions do not sum to zero");

  const order = (a: string, b: string): number =>
    a === b ? 0 : a === VAULT ? 1 : b === VAULT ? -1 : compareAddresses(a, b);
  const edgeOrder = (a: Edge, b: Edge): number =>
    order(a.to, b.to) || (a.invoice === null ? (b.invoice === null ? 0 : 1) : b.invoice === null ? -1 : compareAddresses(a.invoice, b.invoice));
  const out = new Map<string, Edge[]>();
  for (const e of edges) {
    const list = out.get(e.from);
    if (list) list.push(e);
    else out.set(e.from, [e]);
  }
  for (const list of out.values()) list.sort(edgeOrder);
  const nodes = [...out.keys()].sort(order);

  const cycles: ClosingCycle[] = [];
  for (;;) {
    const start = nodes.find((n) => out.get(n)!.some((e) => e.flow > 0n));
    if (start === undefined) return cycles;

    // Walk until a node repeats; the cycle is the part of the walk from that node on.
    const path: Edge[] = [];
    const visitedAt = new Map<string, number>([[start, 0]]);
    let at = start;
    let cycle: Edge[] | null = null;
    while (cycle === null) {
      const next = out.get(at)!.find((e) => e.flow > 0n);
      if (!next) throw new Error("flow is not a circulation"); // unreachable: every node has as much flow out as in
      path.push(next);
      at = next.to;
      const seenAt = visitedAt.get(at);
      if (seenAt !== undefined) cycle = path.slice(seenAt);
      else visitedAt.set(at, path.length);
    }

    const amount = cycle.reduce((m, e) => (e.flow < m ? e.flow : m), cycle[0]!.flow);
    for (const e of cycle) e.flow -= amount;
    cycles.push({
      steps: cycle.filter((e) => e.invoice !== null).map((e) => ({ invoice: e.invoice!, amount })),
      amount,
      viaVault: cycle.some((e) => e.invoice === null),
    });
  }
}
