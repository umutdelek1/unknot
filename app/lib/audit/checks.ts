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

export const CHECK_TITLES: Record<CheckId, string> = {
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

export function auditRound(data: AuditData): AuditReport {
  const round = data.round;
  if (!round) {
    const reason = data.errors[0] ?? "The round account could not be read.";
    return { rows: ORDER.map((id) => unknown(id, reason)), allPassed: false, roundId: null, settleSignature: null, settledAt: null };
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
  const notClosed = "The round is still funding; it has not been settled or aborted.";
  const noHistory = "The round's transaction history could not be read.";
  const noMrs = "The round's MemberRound accounts could not be read.";
  const settleTx: EvidenceLink | undefined = settled ? { kind: "tx", value: settled.tx.signature } : undefined;

  /** Legs of this round: none for an aborted round, the event's for a settled one, null when unknown. */
  const legs: RoundSettledEvent["invoices"] | null =
    state === RoundState.Aborted ? [] : settledEvent ? settledEvent.invoices : null;
  const legsReason =
    state === RoundState.Aborted
      ? "The round was aborted: nothing was set off."
      : !data.history
        ? noHistory
        : settledEvents && settledEvents.length > 1
          ? "More than one RoundSettled event names this round."
          : "No RoundSettled event was found in this round's history.";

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
          ...mrs.map((mr) => ({ text: `${who(mr.data.member)}: net ${formatUnits(mr.data.net)}`, link: { kind: "address" as const, value: mr.address } })),
          { text: `Σ net = ${formatUnits(total)}`, ok: total === 0n },
        ],
        `The net positions add up to ${formatUnits(total)}, not zero.`,
      ),
    );
  }

  // 2. net = Σ legs
  if (funding) rows.push(unknown("net-legs", notClosed));
  else if (!mrs) rows.push(unknown("net-legs", noMrs));
  else if (!legs) rows.push(unknown("net-legs", legsReason));
  else if (!data.invoices) rows.push(unknown("net-legs", "The cluster's invoices could not be read."));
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
    if (missing) rows.push(unknown("net-legs", `Invoice ${shortKey(missing)} named in the RoundSettled event could not be read.`));
    else {
      const inRound = new Set(mrs.map((mr) => mr.data.member));
      const evidence: Evidence[] = mrs.map((mr) => {
        const expected = delta.get(mr.data.member) ?? 0n;
        return {
          text: `${who(mr.data.member)}: net ${formatUnits(mr.data.net)}, legs give ${formatUnits(expected)}`,
          ok: mr.data.net === expected,
          link: settleTx ?? { kind: "address" as const, value: mr.address },
        };
      });
      for (const [member, d] of delta) {
        if (!inRound.has(member)) evidence.push({ text: `${who(member)} appears in a leg (${formatUnits(d)}) but has no MemberRound`, ok: false });
      }
      rows.push(judge("net-legs", evidence, "A member's net position differs from what the set-off legs give."));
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
          ? `${who(mr.data.member)}: budget ${formatUnits(mr.data.budget)}, deposited ${formatUnits(c.deposited)} (event says ${formatUnits(c.lastBudget)})`
          : `${who(mr.data.member)}: budget ${formatUnits(mr.data.budget)}, no BudgetDeposited event`,
        ok,
        link: c?.depositTx ? { kind: "tx" as const, value: c.depositTx } : { kind: "address" as const, value: mr.address },
      };
    });
    for (const [member, c] of cash) {
      if (!inRound.has(member) && c.deposited > 0n) evidence.push({ text: `${who(member)} deposited ${formatUnits(c.deposited)} but has no MemberRound`, ok: false });
    }
    const totalBudget = sum(mrs.map((mr) => mr.data.budget));
    evidence.push({
      text: `Σ budgets ${formatUnits(totalBudget)}, round total ${formatUnits(round.data.totalBudget)}`,
      ok: totalBudget === round.data.totalBudget,
      link: { kind: "address", value: roundAddress },
    });
    rows.push(judge("budgets", evidence, "A budget on chain differs from the deposits recorded in the BudgetDeposited events."));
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
            text: `${who(mr.data.member)}: net ${formatUnits(mr.data.net)} ≥ ${formatUnits(-deposited)} (deposited ${formatUnits(deposited)})`,
            ok: mr.data.net >= -deposited,
            link: { kind: "address" as const, value: mr.address },
          };
        }),
        "A member pays out more than it deposited.",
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
      if (payable < 0n) return { text: `${name}: budget + net = ${formatUnits(payable)}, below zero`, ok: false };
      if (!mr.data.claimed) {
        return claims.length === 0
          ? { text: `${name}: ${formatUnits(payable)} payable, not claimed yet`, ok: true, link: { kind: "address" as const, value: mr.address } }
          : { text: `${name}: a Claimed event exists but the MemberRound is not marked claimed`, ok: false, link: { kind: "tx" as const, value: claims[0]!.tx } };
      }
      if (claims.length !== 1) {
        return { text: `${name}: marked claimed, ${claims.length} Claimed events found`, ok: false, link: { kind: "address" as const, value: mr.address } };
      }
      const claim = claims[0]!;
      return {
        text: `${name}: budget + net = ${formatUnits(payable)}, Claimed ${formatUnits(claim.amount)}`,
        ok: claim.amount === payable,
        link: { kind: "tx" as const, value: claim.tx },
      };
    });
    rows.push(judge("claims", evidence, "A claim differs from budget + net, or its Claimed event is missing."));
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
            text: `Invoice ${shortKey(leg.invoice)}: ${formatUnits(leg.x)} of ${formatUnits(leg.prevOutstanding)} outstanding${cents ? "" : ", not a whole number of cents"}`,
            ok: cents && leg.x <= leg.prevOutstanding,
            link: settleTx ?? { kind: "address" as const, value: leg.invoice },
          };
        }),
        "A set-off exceeds the amount outstanding before it, or is not in whole cents.",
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
          { text: `Σ x over ${settledEvent.invoices.length} legs = ${formatUnits(legsTotal)}`, link: settleTx },
          { text: `RoundSettled total_x = ${formatUnits(settledEvent.totalX)}`, ok: settledEvent.totalX === legsTotal, link: settleTx },
          { text: `Round account total_x = ${formatUnits(round.data.totalX)}`, ok: round.data.totalX === legsTotal, link: { kind: "address", value: roundAddress } },
        ],
        "The recorded total differs from the sum of the legs.",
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
      { text: `In: ${formatUnits(vaultIn)} (BudgetDeposited)`, link: vaultLink },
      { text: `Out: ${formatUnits(vaultOut)} (Claimed)`, link: vaultLink },
    ];
    if (claimedCount < mrs.length) {
      rows.push(unknown("vault", `${claimedCount} of ${mrs.length} members have claimed; checked once every member has.`, context));
    } else if (!data.vault || data.vault.amount === null) {
      rows.push(unknown("vault", "The vault balance could not be read.", context));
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
            { text: `In − out = ${formatUnits(owed)}`, ok: vaultIn === vaultOut },
            { text: `Vault holds ${formatUnits(data.vault.amount)}`, ok: surplus >= 0n, link: vaultLink },
            ...(surplus > 0n ? [{ text: `${formatUnits(surplus)} received outside deposit_budget (a plain transfer to the vault)`, link: vaultLink }] : []),
          ],
          "The vault did not pay out exactly what it took in.",
        ),
      );
    }
  }

  // 9. solver re-run on the input rebuilt from chain (plan §6c)
  rows.push(solverRow(data, round, settled, settledEvent, located, legsReason, notClosed));

  const allPassed = rows.every((r) => r.status === "pass" || r.status === "equivalent");
  return {
    rows,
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
        reason: `The history does not account for invoice ${shortKey(inv.address)}: ${formatUnits(inv.data.amount)} issued, ${formatUnits(inv.data.outstanding)} outstanding, ${formatUnits(accounted)} by the events.`,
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
): CheckRow {
  const id: CheckId = "solver";
  if (round.data.state === RoundState.Funding) return unknown(id, notClosed);
  if (!settled || !settledEvent || !located) return unknown(id, legsReason);
  if (!data.cluster) return unknown(id, "The cluster account could not be read.");
  if (!data.memberRounds) return unknown(id, "The round's MemberRound accounts could not be read.");
  if (!data.invoices) return unknown(id, "The cluster's invoices could not be read.");
  const settleLink: EvidenceLink = { kind: "tx", value: settled.tx.signature };

  const rebuilt = data.solverOutstanding ?? outstandingAtRound(data.invoices, located, settled.index);
  if ("reason" in rebuilt) return unknown(id, rebuilt.reason);
  // Cross-check: what was rebuilt must equal the event's "previous outstanding" for every touched invoice.
  for (const leg of settledEvent.invoices) {
    const value = rebuilt.outstanding.get(leg.invoice);
    if (value !== leg.prevOutstanding) {
      return unknown(
        id,
        `Rebuilt outstanding of invoice ${shortKey(leg.invoice)} is ${formatUnits(value ?? null)}, the RoundSettled event says ${formatUnits(leg.prevOutstanding)}.`,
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
    return unknown(id, `The solver could not run on the rebuilt input: ${e instanceof Error ? e.message : String(e)}`);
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
      text: `Rebuilt from chain: ${input.members.length} members, ${input.invoices.length} eligible invoices, budgets ${formatUnits(budgets)}, cutoff ${new Date(Number(round.data.cutoffTs) * 1000).toISOString().slice(0, 19).replace("T", " ")} UTC`,
      link: { kind: "address", value: round.address },
    },
    ...touched.map((inv) => ({
      text: `Invoice ${shortKey(inv)}: on chain ${formatUnits(chainX.get(inv) ?? 0n)}, re-run ${formatUnits(rerunX.get(inv) ?? 0n)}`,
      ok: chainX.get(inv) === rerunX.get(inv) ? true : null,
      link: settleLink,
    })),
    {
      text: `Objective Σ (W + days) × x: on chain ${chainObjective === null ? "—" : chainObjective.toLocaleString("en-US")}, re-run ${result.objective.toLocaleString("en-US")}`,
      ok: chainObjective === result.objective,
      link: settleLink,
    },
    { text: `Debt closed: on chain ${formatUnits(settledEvent.totalX)}, re-run ${formatUnits(result.closed)}`, ok: settledEvent.totalX === result.closed ? true : null },
  ];
  if (chainObjective === null) {
    return {
      id,
      title: CHECK_TITLES[id],
      status: "fail",
      reason: "The settlement touches an invoice that was not eligible at the round's cutoff.",
      evidence,
    };
  }
  if (sameX) return { id, title: CHECK_TITLES[id], status: "pass", evidence };
  if (chainObjective === result.objective) {
    return {
      id,
      title: CHECK_TITLES[id],
      status: "equivalent",
      reason: "Equivalent optimum: the re-run picks different amounts with the same objective value.",
      evidence,
    };
  }
  return {
    id,
    title: CHECK_TITLES[id],
    status: "fail",
    reason: `The re-run reaches objective ${result.objective}, the settlement on chain ${chainObjective}.`,
    evidence,
  };
}
