// The position the liquidity slider simulates (DESIGN §7.9): the debt as it stood when the round began.
// Pure function of chain accounts and the round's RoundSettled event.

import type { Address } from "@solana/kit";
import {
  daysOverdue,
  ineligibility,
  RoundState,
  type Cluster,
  type Invoice,
  type Keyed,
  type Member,
  type Round,
  type RoundSettledEvent,
} from "@unknot/client";
import type { SolverInvoice } from "@unknot/solver";

export interface LiquidityBase {
  members: string[];
  invoices: SolverInvoice[];
  /**
   * "round-start": amounts as they were when the round began (before the round's own x). "today": the round is
   * settled but its event could not be read, so the slider falls back to what is outstanding now.
   */
  basis: "round-start" | "today";
}

/** What a round could close from the position at its start. Invoices that were not eligible at the cutoff are left out. */
export function liquidityBase(input: {
  members: readonly Keyed<Member>[];
  invoices: readonly Keyed<Invoice>[];
  round: Keyed<Round>;
  cluster: Keyed<Cluster>;
  /** RoundSettled of this round, when it has settled and the event has been read. */
  settled: RoundSettledEvent | null;
}): LiquidityBase {
  const { round, cluster } = input;
  const members = input.members.map((m) => m.address as string);
  const participants = new Set<Address>(input.members.map((m) => m.address));
  const prev = new Map<string, bigint>();
  if (input.settled && input.settled.round === round.address) for (const i of input.settled.invoices) prev.set(i.invoice, i.prevOutstanding);

  const invoices: SolverInvoice[] = [];
  for (const { address, data } of input.invoices) {
    const atStart: Invoice = prev.has(address) ? { ...data, outstanding: prev.get(address)! } : data;
    if (ineligibility(atStart, { round: round, cluster }, participants) !== null) continue;
    invoices.push({
      address,
      debtor: atStart.debtor,
      seller: atStart.seller,
      outstanding: atStart.outstanding,
      daysOverdue: daysOverdue(round.data.cutoffTs, atStart.dueTs),
    });
  }
  const unreadable = round.data.state === RoundState.Settled && input.settled === null;
  return { members, invoices, basis: unreadable ? "today" : "round-start" };
}
