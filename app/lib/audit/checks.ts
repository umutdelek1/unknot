// "Audit this round" (DESIGN §7.11, plan §6c): recompute a round from chain data alone.
// Pure functions, no I/O. Every row is computed from the accounts and events in AuditData;
// a row whose inputs could not be read is "unknown", never "pass".
// Relative imports only, so node:test can load this file.

import type { Address } from "@solana/kit";
import {
  buildSolverInput,
  daysOverdue,
  RoundState,
  type AuditEvent,
  type Cluster,
  type Invoice,
  type Keyed,
  type Member,
  type MemberRound,
  type Round,
  type RoundSettledEvent,
} from "@unknot/client";
import { CENT, solve, W, type SolverResult } from "@unknot/solver";
import { english, type MessageKey, type Translate } from "../i18n.ts";
import { formatUnits, shortKey } from "../format.ts";
import { memberName } from "../sandbox/derive.ts";

export type CheckStatus = "pass" | "equivalent" | "fail" | "unknown";

export interface EvidenceLink {
  kind: "tx" | "address";
  value: string;
}

export interface Evidence {
  text: string;
  /** Result of this line alone; absent for plain context lines. */
  ok?: boolean | null;
  link?: EvidenceLink;
}

export type CheckId =
  | "net-sum"
  | "net-legs"
  | "budgets"
  | "budget-limit"
  | "claims"
  | "legs"
  | "total-x"
  | "vault"
  | "solver";

export interface CheckRow {
  id: CheckId;
  title: string;
  status: CheckStatus;
  /** Why the row is unknown or failed, in one sentence. */
  reason?: string;
  evidence: Evidence[];
}

/** One successful transaction that touched the cluster, with the unknot events it emitted. */
export interface ChainTx {
  signature: string;
  slot: bigint;
  /** Unix seconds, or null when the RPC did not report it. */
  blockTime: number | null;
  events: AuditEvent[];
}

/** Everything the audit reads from chain. `null` = could not be read. */
export interface AuditData {
  roundAddress: Address;
  round: Keyed<Round> | null;
  cluster: Keyed<Cluster> | null;
  /** Members of the cluster, for names only. */
  members: Keyed<Member>[] | null;
  /** MemberRound accounts with mr.round == round. */
  memberRounds: Keyed<MemberRound>[] | null;
  /** Invoices of the cluster, live state. */
  invoices: Keyed<Invoice>[] | null;
  /** Transactions with audit events for the target round, in chronological order. */
  history: ChainTx[] | null;
  /** Reconstructed invoice balances for a scoped history read. */
  solverOutstanding?: ReturnType<typeof outstandingAtRound>;
  vault: { address: Address; amount: bigint | null } | null;
  /** What could not be read, for the page's notice. */
  errors: string[];
}

export interface AuditReport {
  rows: CheckRow[];
  /** Every row passed (an equivalent optimum counts as passed). */
  allPassed: boolean;
  roundId: bigint | null;
  settleSignature: string | null;
  /** Block time of the settle transaction (unix seconds). */
  settledAt: number | null;
}

export const CHECK_TITLES: Record<CheckId, MessageKey> = {
  "net-sum": "Net positions sum to zero",
  "net-legs": "Each net position follows from the set-off legs",
  budgets: "Budgets equal the deposits",
  "budget-limit": "No member pays more than its budget",
  claims: "Each claim is budget + net, never negative, and matches its Claimed event",
  legs: "Each set-off is within the outstanding amount, in whole cents",
  "total-x": "Total set-off equals the sum of the legs",
  vault: "The vault paid out what it took in",
  solver: "Re-running the solver gives the same set-off",
};

const ORDER: CheckId[] = ["net-sum", "net-legs", "budgets", "budget-limit", "claims", "legs", "total-x", "vault", "solver"];

const unknown = (id: CheckId, reason: string, evidence: Evidence[] = []): CheckRow => ({
  id,
  title: CHECK_TITLES[id],
  status: "unknown",
  reason,
  evidence,
});

/** pass when every line is ok, fail when one is not. */
function judge(id: CheckId, evidence: Evidence[], failReason: string): CheckRow {
  const failed = evidence.some((e) => e.ok === false);
  return failed
    ? { id, title: CHECK_TITLES[id], status: "fail", reason: failReason, evidence }
    : { id, title: CHECK_TITLES[id], status: "pass", evidence };
}

const sum = (values: Iterable<bigint>): bigint => {
  let s = 0n;
  for (const v of values) s += v;
  return s;
};

export interface LocatedEvent {
  event: AuditEvent;
  tx: ChainTx;
  /** Position in the whole history (chronological). */
  index: number;
}

export function flatten(history: readonly ChainTx[]): LocatedEvent[] {
  const out: LocatedEvent[] = [];
  for (const tx of history) for (const event of tx.events) out.push({ event, tx, index: out.length });
  return out;
}

interface MemberCash {
  deposited: bigint;
  /** `budget` field of the latest BudgetDeposited event. */
  lastBudget: bigint;
  depositTx: string;
  claims: { amount: bigint; tx: string }[];
}

/** Total set-off objective of a list of legs: Σ (W + days) × x / CENT, as the solver defines it. */
export function objectiveOf(
  legs: readonly { invoice: string; x: bigint }[],
  days: ReadonlyMap<string, number>,
): bigint | null {
  let total = 0n;
  for (const leg of legs) {
    const d = days.get(leg.invoice);
    if (d === undefined) return null;
    total += BigInt(W + d) * (leg.x / CENT);
  }
  return total;
}

export function auditRound(data: AuditData, t: Translate = english): AuditReport {
  const round = data.round;
  if (!round) {
    const reason = data.errors[0] ?? t("The round account could not be read.");
    return { rows: ORDER.map((id) => ({ ...unknown(id, reason), title: t(CHECK_TITLES[id]) })), allPassed: false, roundId: null, settleSignature: null, settledAt: null };
  }
  const roundAddress = round.address;
  const state = round.data.state;
  const nameOf = new Map((data.members ?? []).map((m) => [m.address, memberName(m.data)]));
  const who = (member: Address) => nameOf.get(member) || shortKey(member);
  const mrs = data.memberRounds;
  const located = data.history ? flatten(data.history) : null;

  // This round's events.
  const settledEvents = located?.filter((l) => l.event.name === "RoundSettled" && l.event.data.round === roundAddress) ?? null;
  const settled = settledEvents && settledEvents.length === 1 ? settledEvents[0]! : null;
  const settledEvent = settled?.event.name === "RoundSettled" ? settled.event.data : null;
  const cash = new Map<Address, MemberCash>();
  for (const l of located ?? []) {
    const e = l.event;
    if ((e.name === "BudgetDeposited" || e.name === "Claimed") && e.data.round === roundAddress) {
      const c = cash.get(e.data.member) ?? { deposited: 0n, lastBudget: 0n, depositTx: "", claims: [] };
      if (e.name === "BudgetDeposited") {
        c.deposited += e.data.amount;
        c.lastBudget = e.data.budget;
        c.depositTx = l.tx.signature;
      } else {
        c.claims.push({ amount: e.data.amount, tx: l.tx.signature });
      }
      cash.set(e.data.member, c);
    }
  }

  const funding = state === RoundState.Funding;
  const notClosed = t("The round is still funding; it has not been settled or aborted.");
  const noHistory = t("The round's transaction history could not be read.");
  const noMrs = t("The round's MemberRound accounts could not be read.");
  const settleTx: EvidenceLink | undefined = settled ? { kind: "tx", value: settled.tx.signature } : undefined;

  /** Legs of this round: none for an aborted round, the event's for a settled one, null when unknown. */
  const legs: RoundSettledEvent["invoices"] | null =
    state === RoundState.Aborted ? [] : settledEvent ? settledEvent.invoices : null;
  const legsReason =
    state === RoundState.Aborted
      ? t("The round was aborted: nothing was set off.")
      : !data.history
        ? noHistory
        : settledEvents && settledEvents.length > 1
          ? t("More than one RoundSettled event names this round.")
          : t("No RoundSettled event was found in this round's history.");

  const rows: CheckRow[] = [];

  // 1. Σ net = 0
  if (funding) rows.push(unknown("net-sum", notClosed));
  else if (!mrs) rows.push(unknown("net-sum", noMrs));
  else {
    const total = sum(mrs.map((mr) => mr.data.net));
    rows.push(
      judge(
        "net-sum",
        [
          ...mrs.map((mr) => ({ text: t("{0}: net {1}", who(mr.data.member), formatUnits(mr.data.net)), link: { kind: "address" as const, value: mr.address } })),
          { text: t("Σ net = {0}", formatUnits(total)), ok: total === 0n },
        ],
        t("The net positions add up to {0}, not zero.", formatUnits(total)),
      ),
    );
  }

  // 2. net = Σ legs
  if (funding) rows.push(unknown("net-legs", notClosed));
  else if (!mrs) rows.push(unknown("net-legs", noMrs));
  else if (!legs) rows.push(unknown("net-legs", legsReason));
  else if (!data.invoices) rows.push(unknown("net-legs", t("The cluster's invoices could not be read.")));
  else {
    const invoiceOf = new Map(data.invoices.map((i) => [i.address, i.data]));
    const delta = new Map<Address, bigint>();
    let missing: string | null = null;
    for (const leg of legs) {
      const inv = invoiceOf.get(leg.invoice);
      if (!inv) {
        missing = leg.invoice;
        break;
      }
      delta.set(inv.debtor, (delta.get(inv.debtor) ?? 0n) - leg.x);
      delta.set(inv.seller, (delta.get(inv.seller) ?? 0n) + leg.x);
    }
    if (missing) rows.push(unknown("net-legs", t("Invoice {0} named in the RoundSettled event could not be read.", shortKey(missing))));
    else {
      const inRound = new Set(mrs.map((mr) => mr.data.member));
      const evidence: Evidence[] = mrs.map((mr) => {
        const expected = delta.get(mr.data.member) ?? 0n;
        return {
          text: t("{0}: net {1}, legs give {2}", who(mr.data.member), formatUnits(mr.data.net), formatUnits(expected)),
          ok: mr.data.net === expected,
          link: settleTx ?? { kind: "address" as const, value: mr.address },
        };
      });
      for (const [member, d] of delta) {
        if (!inRound.has(member)) evidence.push({ text: t("{0} appears in a leg ({1}) but has no MemberRound", who(member), formatUnits(d)), ok: false });
      }
      rows.push(judge("net-legs", evidence, t("A member's net position differs from what the set-off legs give.")));
    }
  }

  // 3. budgets = deposits
  if (!mrs) rows.push(unknown("budgets", noMrs));
  else if (!data.history) rows.push(unknown("budgets", noHistory));
  else {
    const inRound = new Set(mrs.map((mr) => mr.data.member));
    const evidence: Evidence[] = mrs.map((mr) => {
      const c = cash.get(mr.data.member);
      const ok = !!c && c.deposited === mr.data.budget && c.lastBudget === mr.data.budget;
      return {
        text: c
          ? t("{0}: budget {1}, deposited {2} (event says {3})", who(mr.data.member), formatUnits(mr.data.budget), formatUnits(c.deposited), formatUnits(c.lastBudget))
          : t("{0}: budget {1}, no BudgetDeposited event", who(mr.data.member), formatUnits(mr.data.budget)),
        ok,
        link: c?.depositTx ? { kind: "tx" as const, value: c.depositTx } : { kind: "address" as const, value: mr.address },
      };
    });
    for (const [member, c] of cash) {
      if (!inRound.has(member) && c.deposited > 0n) evidence.push({ text: t("{0} deposited {1} but has no MemberRound", who(member), formatUnits(c.deposited)), ok: false });
    }
    const totalBudget = sum(mrs.map((mr) => mr.data.budget));
    evidence.push({
      text: t("Σ budgets {0}, round total {1}", formatUnits(totalBudget), formatUnits(round.data.totalBudget)),
      ok: totalBudget === round.data.totalBudget,
      link: { kind: "address", value: roundAddress },
    });
    rows.push(judge("budgets", evidence, t("A budget on chain differs from the deposits recorded in the BudgetDeposited events.")));
  }

  // 4. net ≥ −budget (budget = what was actually deposited)
  if (funding) rows.push(unknown("budget-limit", notClosed));
  else if (!mrs) rows.push(unknown("budget-limit", noMrs));
  else if (!data.history) rows.push(unknown("budget-limit", noHistory));
  else {
    rows.push(
      judge(
        "budget-limit",
        mrs.map((mr) => {
          const deposited = cash.get(mr.data.member)?.deposited ?? 0n;
          return {
            text: t("{0}: net {1} ≥ {2} (deposited {3})", who(mr.data.member), formatUnits(mr.data.net), formatUnits(-deposited), formatUnits(deposited)),
            ok: mr.data.net >= -deposited,
            link: { kind: "address" as const, value: mr.address },
          };
        }),
        t("A member pays out more than it deposited."),
      ),
    );
  }

  // 5. claim = budget + net ≥ 0, equal to the Claimed event
  if (funding) rows.push(unknown("claims", notClosed));
  else if (!mrs) rows.push(unknown("claims", noMrs));
  else if (!data.history) rows.push(unknown("claims", noHistory));
  else {
    const evidence: Evidence[] = mrs.map((mr) => {
      const c = cash.get(mr.data.member);
      const payable = (c?.deposited ?? 0n) + mr.data.net;
      const claims = c?.claims ?? [];
      const name = who(mr.data.member);
      if (payable < 0n) return { text: t("{0}: budget + net = {1}, below zero", name, formatUnits(payable)), ok: false };
      if (!mr.data.claimed) {
        return claims.length === 0
          ? { text: t("{0}: {1} payable, not claimed yet", name, formatUnits(payable)), ok: true, link: { kind: "address" as const, value: mr.address } }
          : { text: t("{0}: a Claimed event exists but the MemberRound is not marked claimed", name), ok: false, link: { kind: "tx" as const, value: claims[0]!.tx } };
      }
      if (claims.length !== 1) {
        return { text: t("{0}: marked claimed, {1} Claimed events found", name, claims.length), ok: false, link: { kind: "address" as const, value: mr.address } };
      }
      const claim = claims[0]!;
      return {
        text: t("{0}: budget + net = {1}, Claimed {2}", name, formatUnits(payable), formatUnits(claim.amount)),
        ok: claim.amount === payable,
        link: { kind: "tx" as const, value: claim.tx },
      };
    });
    rows.push(judge("claims", evidence, t("A claim differs from budget + net, or its Claimed event is missing.")));
  }

  // 6. x ≤ previous outstanding, whole cents
  if (funding) rows.push(unknown("legs", notClosed));
  else if (!legs || state === RoundState.Aborted) rows.push(unknown("legs", legsReason));
  else {
    rows.push(
      judge(
        "legs",
        legs.map((leg) => {
          const cents = leg.x > 0n && leg.x % CENT === 0n;
          return {
            text: t("Invoice {0}: {1} of {2} outstanding{3}", shortKey(leg.invoice), formatUnits(leg.x), formatUnits(leg.prevOutstanding), leg.x % CENT === 0n ? "" : t(", not a whole number of cents")),
            ok: cents && leg.x <= leg.prevOutstanding,
            link: settleTx ?? { kind: "address" as const, value: leg.invoice },
          };
        }),
        t("A set-off exceeds the amount outstanding before it, or is not in whole cents."),
      ),
    );
  }

  // 7. total_x = Σ x
  if (funding) rows.push(unknown("total-x", notClosed));
  else if (!settledEvent) rows.push(unknown("total-x", legsReason));
  else {
    const legsTotal = sum(settledEvent.invoices.map((l) => l.x));
    rows.push(
      judge(
        "total-x",
        [
          { text: t("Σ x over {0} legs = {1}", settledEvent.invoices.length, formatUnits(legsTotal)), link: settleTx },
          { text: t("RoundSettled total_x = {0}", formatUnits(settledEvent.totalX)), ok: settledEvent.totalX === legsTotal, link: settleTx },
          { text: t("Round account total_x = {0}", formatUnits(round.data.totalX)), ok: round.data.totalX === legsTotal, link: { kind: "address", value: roundAddress } },
        ],
        t("The recorded total differs from the sum of the legs."),
      ),
    );
  }

  // 8. vault in = out once every member has claimed
  if (funding) rows.push(unknown("vault", notClosed));
  else if (!mrs) rows.push(unknown("vault", noMrs));
  else if (!data.history) rows.push(unknown("vault", noHistory));
  else {
    const claimedCount = mrs.filter((mr) => mr.data.claimed).length;
    const vaultIn = sum([...cash.values()].map((c) => c.deposited));
    const vaultOut = sum([...cash.values()].flatMap((c) => c.claims.map((x) => x.amount)));
    const vaultLink: EvidenceLink | undefined = data.vault ? { kind: "address", value: data.vault.address } : undefined;
    const context: Evidence[] = [
      { text: t("In: {0} (BudgetDeposited)", formatUnits(vaultIn)), link: vaultLink },
      { text: t("Out: {0} (Claimed)", formatUnits(vaultOut)), link: vaultLink },
    ];
    if (claimedCount < mrs.length) {
      rows.push(unknown("vault", t("{0} of {1} members have claimed; checked once every member has.", claimedCount, mrs.length), context));
    } else if (!data.vault || data.vault.amount === null) {
      rows.push(unknown("vault", t("The vault balance could not be read."), context));
    } else {
      // Anyone can send tokens to a token account, so the vault may hold more than in − out; that surplus is shown,
      // not judged (security review 2, M-2). Less than in − out would mean a payout the events do not show.
      const owed = vaultIn - vaultOut;
      const surplus = data.vault.amount - owed;
      rows.push(
        judge(
          "vault",
          [
            ...context,
            { text: t("In − out = {0}", formatUnits(owed)), ok: vaultIn === vaultOut },
            { text: t("Vault holds {0}", formatUnits(data.vault.amount)), ok: surplus >= 0n, link: vaultLink },
            ...(surplus > 0n ? [{ text: t("{0} received outside deposit_budget (a plain transfer to the vault)", formatUnits(surplus)), link: vaultLink }] : []),
          ],
          t("The vault did not pay out exactly what it took in."),
        ),
      );
    }
  }

  // 9. solver re-run on the input rebuilt from chain (plan §6c)
  rows.push(solverRow(data, round, settled, settledEvent, located, legsReason, notClosed, t));

  const allPassed = rows.every((r) => r.status === "pass" || r.status === "equivalent");
  return {
    rows: rows.map((row) => ({ ...row, title: t(CHECK_TITLES[row.id]) })),
    allPassed,
    roundId: round.data.id,
    settleSignature: settled?.tx.signature ?? null,
    settledAt: settled?.tx.blockTime ?? null,
  };
}

/**
 * Outstanding amount of each invoice just before round k settled (plan §6c):
 * outstanding now + every x from round k's RoundSettled onward + every reduction after it.
 * Reductions are impossible while a round is active, so "after cutoff_k" = "after settle_k".
 * Null with a reason when the history does not account for every invoice's current amount.
 */
export function outstandingAtRound(
  invoices: readonly Keyed<Invoice>[],
  located: readonly LocatedEvent[],
  settledIndex: number,
  t: Translate = english,
): { outstanding: Map<Address, bigint> } | { reason: string } {
  const allX = new Map<string, bigint>();
  const allReduced = new Map<string, bigint>();
  const fromK = new Map<string, bigint>();
  for (const l of located) {
    const e = l.event;
    if (e.name === "RoundSettled") {
      for (const leg of e.data.invoices) {
        allX.set(leg.invoice, (allX.get(leg.invoice) ?? 0n) + leg.x);
        if (l.index >= settledIndex) fromK.set(leg.invoice, (fromK.get(leg.invoice) ?? 0n) + leg.x);
      }
    } else if (e.name === "InvoiceReduced") {
      allReduced.set(e.data.invoice, (allReduced.get(e.data.invoice) ?? 0n) + e.data.amount);
      if (l.index > settledIndex) fromK.set(e.data.invoice, (fromK.get(e.data.invoice) ?? 0n) + e.data.amount);
    }
  }
  const outstanding = new Map<Address, bigint>();
  for (const inv of invoices) {
    // Completeness: amount − Σ every x − Σ every reduction must be what is outstanding now.
    const accounted = inv.data.amount - (allX.get(inv.address) ?? 0n) - (allReduced.get(inv.address) ?? 0n);
    if (accounted !== inv.data.outstanding) {
      return {
        reason: t("The history does not account for invoice {0}: {1} issued, {2} outstanding, {3} by the events.", shortKey(inv.address), formatUnits(inv.data.amount), formatUnits(inv.data.outstanding), formatUnits(accounted)),
      };
    }
    outstanding.set(inv.address, inv.data.outstanding + (fromK.get(inv.address) ?? 0n));
  }
  return { outstanding };
}

function solverRow(
  data: AuditData,
  round: Keyed<Round>,
  settled: LocatedEvent | null,
  settledEvent: RoundSettledEvent | null,
  located: LocatedEvent[] | null,
  legsReason: string,
  notClosed: string,
  t: Translate,
): CheckRow {
  const id: CheckId = "solver";
  if (round.data.state === RoundState.Funding) return unknown(id, notClosed);
  if (!settled || !settledEvent || !located) return unknown(id, legsReason);
  if (!data.cluster) return unknown(id, t("The cluster account could not be read."));
  if (!data.memberRounds) return unknown(id, t("The round's MemberRound accounts could not be read."));
  if (!data.invoices) return unknown(id, t("The cluster's invoices could not be read."));
  const settleLink: EvidenceLink = { kind: "tx", value: settled.tx.signature };

  const rebuilt = data.solverOutstanding ?? outstandingAtRound(data.invoices, located, settled.index, t);
  if ("reason" in rebuilt) return unknown(id, rebuilt.reason);
  // Cross-check: what was rebuilt must equal the event's "previous outstanding" for every touched invoice.
  for (const leg of settledEvent.invoices) {
    const value = rebuilt.outstanding.get(leg.invoice);
    if (value !== leg.prevOutstanding) {
      return unknown(
        id,
        t("Rebuilt outstanding of invoice {0} is {1}, the RoundSettled event says {2}.", shortKey(leg.invoice), formatUnits(value ?? null), formatUnits(leg.prevOutstanding)),
      );
    }
  }

  const snapshot = {
    round,
    cluster: data.cluster,
    memberRounds: data.memberRounds,
    invoices: data.invoices.map((inv) => ({ address: inv.address, data: { ...inv.data, outstanding: rebuilt.outstanding.get(inv.address)! } })),
  };
  const input = buildSolverInput(snapshot);
  let result: SolverResult;
  try {
    result = solve(input);
  } catch (e) {
    return unknown(id, t === english
      ? t("The solver could not run on the rebuilt input: {0}", e instanceof Error ? e.message : String(e))
      : t("The solver could not run on the rebuilt input."));
  }

  const days = new Map(input.invoices.map((inv) => [inv.address, inv.daysOverdue]));
  const chainLegs = settledEvent.invoices.map((l) => ({ invoice: l.invoice as string, x: l.x }));
  const chainObjective = objectiveOf(chainLegs, days);
  const rerunX = new Map(result.fills.map((f) => [f.invoice, f.x]));
  const chainX = new Map(chainLegs.map((l) => [l.invoice, l.x]));
  const touched = [...new Set([...chainX.keys(), ...rerunX.keys()])].sort();
  const sameX = touched.every((inv) => chainX.get(inv) === rerunX.get(inv));

  const budgets = sum(Object.values(input.budgets ?? {}));
  const evidence: Evidence[] = [
    {
      text: t("Rebuilt from chain: {0} members, {1} eligible invoices, budgets {2}, cutoff {3} UTC", input.members.length, input.invoices.length, formatUnits(budgets), new Date(Number(round.data.cutoffTs) * 1000).toISOString().slice(0, 19).replace("T", " ")),
      link: { kind: "address", value: round.address },
    },
    ...touched.map((inv) => ({
      text: t("Invoice {0}: on chain {1}, re-run {2}", shortKey(inv), formatUnits(chainX.get(inv) ?? 0n), formatUnits(rerunX.get(inv) ?? 0n)),
      ok: chainX.get(inv) === rerunX.get(inv) ? true : null,
      link: settleLink,
    })),
    {
      text: t("Objective Σ (W + days) × x: on chain {0}, re-run {1}", chainObjective === null ? "—" : chainObjective.toLocaleString("en-US"), result.objective.toLocaleString("en-US")),
      ok: chainObjective === result.objective,
      link: settleLink,
    },
    { text: t("Debt closed: on chain {0}, re-run {1}", formatUnits(settledEvent.totalX), formatUnits(result.closed)), ok: settledEvent.totalX === result.closed ? true : null },
  ];
  if (chainObjective === null) {
    return {
      id,
      title: CHECK_TITLES[id],
      status: "fail",
      reason: t("The settlement touches an invoice that was not eligible at the round's cutoff."),
      evidence,
    };
  }
  if (sameX) return { id, title: CHECK_TITLES[id], status: "pass", evidence };
  if (chainObjective === result.objective) {
    return {
      id,
      title: CHECK_TITLES[id],
      status: "equivalent",
      reason: t("Equivalent optimum: the re-run picks different amounts with the same objective value."),
      evidence,
    };
  }
  return {
    id,
    title: CHECK_TITLES[id],
    status: "fail",
    reason: t("The re-run reaches objective {0}, the settlement on chain {1}.", result.objective, chainObjective),
    evidence,
  };
}
