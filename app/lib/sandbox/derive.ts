// Pure functions from chain accounts to what the screens show. No I/O, no hard-coded figures:
// every number is computed from Cluster, Member, Invoice, Round and MemberRound data.
// Relative imports only, so node:test can load this file.

import type { Address } from "@solana/kit";
import {
  InvoiceStatus as InvoiceStatusValue,
  RoundState as RoundStateValue,
  type Invoice,
  type Keyed,
  type Member,
  type MemberRound,
  type Round,
} from "@unknot/client";
import type { InvoiceStatus as SlipStatus } from "../../components/ui/InvoiceSlip.tsx";

const SECONDS_PER_DAY = 86_400;
const utf8 = new TextDecoder("utf-8");

/** A zero-padded fixed-size text field (Member.name, Member.vat) → string. */
export function decodeFixed(bytes: ArrayLike<number>): string {
  const arr = Uint8Array.from(bytes);
  const end = arr.indexOf(0);
  return utf8.decode(end === -1 ? arr : arr.subarray(0, end));
}

export const memberName = (m: Member): string => decodeFixed(m.name);
export const memberVat = (m: Member): string => decodeFixed(m.vat);

export function hex(bytes: ArrayLike<number>): string {
  return Array.from(Uint8Array.from(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** An invoice that counts as debt: the debtor accepted it and something is still outstanding. */
export function isOpenDebt(inv: Invoice): boolean {
  return inv.status === InvoiceStatusValue.Accepted && inv.outstanding > 0n;
}

export interface MemberTotals {
  /** What the member owes as debtor. */
  owes: bigint;
  /** What the member is owed as seller. */
  owed: bigint;
}

export function memberTotals(members: readonly Keyed<Member>[], invoices: readonly Keyed<Invoice>[]): Map<Address, MemberTotals> {
  const totals = new Map<Address, MemberTotals>(members.map((m) => [m.address, { owes: 0n, owed: 0n }]));
  for (const { data: inv } of invoices) {
    if (!isOpenDebt(inv)) continue;
    const debtor = totals.get(inv.debtor);
    const seller = totals.get(inv.seller);
    if (debtor) debtor.owes += inv.outstanding;
    if (seller) seller.owed += inv.outstanding;
  }
  return totals;
}

export interface Outstanding {
  /** Σ outstanding over accepted invoices. */
  amount: bigint;
  /** Accepted invoices with something outstanding. */
  count: number;
  /** Invoices created but not yet accepted by their debtor. */
  awaiting: number;
}

export function totalOutstanding(invoices: readonly Keyed<Invoice>[]): Outstanding {
  let amount = 0n;
  let count = 0;
  let awaiting = 0;
  for (const { data: inv } of invoices) {
    if (isOpenDebt(inv)) {
      amount += inv.outstanding;
      count += 1;
    } else if (inv.status === InvoiceStatusValue.Created) awaiting += 1;
  }
  return { amount, count, awaiting };
}

/** The cluster's debt over accepted invoices: what was invoiced and what is still outstanding (chain accounts only). */
export function clusterDebt(invoices: readonly Keyed<Invoice>[]): { invoiced: bigint; outstanding: bigint } {
  let invoiced = 0n;
  let outstanding = 0n;
  for (const { data: inv } of invoices) {
    if (inv.status !== InvoiceStatusValue.Accepted) continue;
    invoiced += inv.amount;
    outstanding += inv.outstanding;
  }
  return { invoiced, outstanding };
}

/** `cells[d][s]`: what members[d] owes members[s], over accepted invoices. */
export function debtMatrix(members: readonly Keyed<Member>[], invoices: readonly Keyed<Invoice>[]): bigint[][] {
  const index = new Map(members.map((m, i) => [m.address, i]));
  const cells = members.map(() => members.map(() => 0n));
  for (const { data: inv } of invoices) {
    if (!isOpenDebt(inv)) continue;
    const d = index.get(inv.debtor);
    const s = index.get(inv.seller);
    if (d !== undefined && s !== undefined) cells[d]![s]! += inv.outstanding;
  }
  return cells;
}

/**
 * Display order of members: by the order of `preferred` (the browser knows which ops key is which company),
 * the rest by name. Without any preference this is plain alphabetical order, derived only from chain data.
 */
export function sortMembers(members: readonly Keyed<Member>[], preferredOpsKeys: readonly string[] = []): Keyed<Member>[] {
  const rank = new Map(preferredOpsKeys.map((k, i) => [k, i]));
  return [...members].sort((a, b) => {
    const ra = rank.get(a.data.opsKey) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(b.data.opsKey) ?? Number.MAX_SAFE_INTEGER;
    return ra !== rb ? ra - rb : memberName(a.data).localeCompare(memberName(b.data));
  });
}

export interface SlipState {
  status: SlipStatus;
  /** Seconds until an accepted invoice may enter a round (chain clock); null when not counting. */
  eligibleInSeconds: number | null;
}

/** Slip status of an invoice at chain time `now` (unix seconds). */
export function slipState(inv: Invoice, eligibilityDelayS: bigint, now: number | null): SlipState {
  switch (inv.status) {
    case InvoiceStatusValue.Created:
      return { status: "created", eligibleInSeconds: null };
    case InvoiceStatusValue.Vetoed:
      return { status: "vetoed", eligibleInSeconds: null };
    case InvoiceStatusValue.Accepted: {
      if (inv.outstanding === 0n) return { status: "settled", eligibleInSeconds: null };
      if (inv.outstanding < inv.amount) return { status: "partial", eligibleInSeconds: null };
      const left = now === null ? null : Number(inv.acceptedAt + eligibilityDelayS) - now;
      if (left !== null && left > 0) return { status: "eligible", eligibleInSeconds: left };
      return { status: "accepted", eligibleInSeconds: null };
    }
    default:
      // Disputed is not drawn on a slip; it is not accepted debt either.
      return { status: "created", eligibleInSeconds: null };
  }
}

/** Whole days between the due date and chain time; null when either is unknown. Negative = not yet due. */
export function daysSinceDue(dueTs: bigint, now: number | null): number | null {
  if (now === null) return null;
  return Math.floor((now - Number(dueTs)) / SECONDS_PER_DAY);
}

/** Cash that moved through the vault in a settled round: Σ max(net, 0). */
export function cashUsed(memberRounds: readonly Keyed<MemberRound>[]): bigint {
  let sum = 0n;
  for (const { data } of memberRounds) if (data.net > 0n) sum += data.net;
  return sum;
}

/** What a member may take out: budget + net once Settled, budget when Aborted; null while Funding. */
export function claimAmount(round: Round, mr: MemberRound): bigint | null {
  if (round.state === RoundStateValue.Settled) return mr.budget + mr.net;
  if (round.state === RoundStateValue.Aborted) return mr.budget;
  return null;
}

export type RoundPhase = "funding" | "closed-funding" | "settled" | "aborted";

/** Where a round stands on the chain clock. Funding rounds split at funding_deadline. */
export function roundPhase(round: Round, now: number | null): RoundPhase | null {
  if (round.state === RoundStateValue.Settled) return "settled";
  if (round.state === RoundStateValue.Aborted) return "aborted";
  if (now === null) return null;
  return now < Number(round.fundingDeadline) ? "funding" : "closed-funding";
}

/**
 * Active step of the round rail: 0 Open … 4 Claim, 5 = all done, null = unknown.
 * `previewed` is the only non-chain input: the browser has run the solver (step III done).
 */
export function railCurrent(
  round: Round | null,
  now: number | null,
  previewed: boolean,
  memberRounds: readonly Keyed<MemberRound>[],
  memberCount: number,
): number | null {
  if (!round) return null;
  const phase = roundPhase(round, now);
  if (phase === null) return null;
  if (phase === "funding") return 1;
  if (phase === "closed-funding") return previewed ? 3 : 2;
  const allClaimed = memberCount > 0 && memberRounds.length >= memberCount && memberRounds.every((mr) => mr.data.claimed);
  return allClaimed ? 5 : 4;
}

/** Seconds left until `deadline` on the chain clock, never negative; null when the clock is unknown. */
export function secondsLeft(deadline: bigint, now: number | null): number | null {
  return now === null ? null : Math.max(0, Number(deadline) - now);
}

/** Invoices a round opened now at chain time `now` would take in: accepted, past the delay, due, something outstanding. */
export function eligibleInvoices(invoices: readonly Keyed<Invoice>[], eligibilityDelayS: bigint, now: number | null): Keyed<Invoice>[] {
  if (now === null) return [];
  return invoices.filter(
    ({ data: inv }) => isOpenDebt(inv) && Number(inv.acceptedAt + eligibilityDelayS) <= now && Number(inv.dueTs) <= now,
  );
}

/** Seconds until every accepted invoice has passed the eligibility delay; null when none is still waiting. */
export function secondsUntilEligible(invoices: readonly Keyed<Invoice>[], eligibilityDelayS: bigint, now: number | null): number | null {
  if (now === null) return null;
  let wait = 0;
  for (const { data: inv } of invoices) {
    if (!isOpenDebt(inv)) continue;
    wait = Math.max(wait, Number(inv.acceptedAt + eligibilityDelayS) - now);
  }
  return wait > 0 ? wait : null;
}
