// Fraud desk, server side: the two "solver key stolen" scenarios of docs/DESIGN.md §7.10 and plan section 6b.
//
// The program accepts settle_round only from the round's solver, so showing BudgetDeficit or NotYetEligible
// needs a settle transaction signed by the real solver key (anything else answers NotSolver). This module builds
// exactly two fixed transactions and nothing else:
//
//   overbudget  the solver run with inflated budgets, sent against the real ones → BudgetDeficit
//   ineligible  one leg on an invoice accepted inside the eligibility delay      → NotYetEligible
//
// Safety: every transaction is simulated first. It is sent (only when the caller asks to record it, with
// skipPreflight) when the simulation fails with exactly the expected program error. A simulation that succeeds
// or fails otherwise is never sent: a valid settle would really settle the round. Server only.

import {
  getBase64EncodedWireTransaction,
  type Address,
  type Base64EncodedWireTransaction,
  type Blockhash,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import { compareAddresses } from "@unknot/solver";
import {
  buildSolverInput,
  customErrorCode,
  InvoiceStatus,
  planSettlement,
  RoundState,
  unknotErrorName,
  type RoundSnapshot,
  type SettlementPlan,
} from "@unknot/client";
import type { SettleArgs } from "@unknot/solver";
import { BadRequest, Conflict } from "./http.ts";
import { RelayRejection } from "./relay-policy.ts";
import { buildSettleTransaction, SIMULATION_CU_LIMIT } from "./settle.ts";

/** One euro cent in 6-decimal units (SPEC: amounts are cent multiples). */
const CENT_UNITS = 10_000n;

export const ATTACK_SCENARIOS = ["overbudget", "ineligible"] as const;
export type AttackScenario = (typeof ATTACK_SCENARIOS)[number];

/** The only program error each scenario may be recorded with. */
export const EXPECTED_ERROR: Record<AttackScenario, string> = {
  overbudget: "BudgetDeficit",
  ineligible: "NotYetEligible",
};

export interface AttackRpc {
  snapshot(round: Address): Promise<RoundSnapshot>;
  /** Clock sysvar, unix seconds. */
  chainTime(): Promise<bigint>;
  blockhash(): Promise<{ blockhash: Blockhash; lastValidBlockHeight: bigint }>;
  simulate(wire: Base64EncodedWireTransaction): Promise<{ err: unknown; logs: readonly string[] }>;
  /** Sends with skipPreflight and returns once the (failed) transaction has landed. */
  sendRecorded(wire: Base64EncodedWireTransaction): Promise<{ signature: Signature; err: unknown }>;
}

export interface AttackDeps {
  rpc: AttackRpc;
  solver: KeyPairSigner;
  relayer: KeyPairSigner;
  operator: Address;
}

export interface AttackRequest {
  cluster: Address;
  round: Address;
  scenario: AttackScenario;
  record: boolean;
}

export interface AttackOutcome {
  scenario: AttackScenario;
  /** SPEC name of the program error the transaction was rejected with. */
  error: string;
  logs: string[];
  /** Set when the rejected transaction was recorded on chain. */
  signature: Signature | null;
}

/** Budgets the solver may assume: enough for every member to pay out all the debt in the cluster. */
function inflatedBudget(budget: bigint, totalDebt: bigint): bigint {
  return budget * 10n + totalDebt;
}

export interface OverBudgetPlan {
  plan: SettlementPlan;
  /** Members whose net would fall below minus their real budget. */
  deficits: { member: Address; net: bigint; budget: bigint }[];
}

/**
 * The solver run on budgets nobody deposited. Its legs are valid in every other respect (sorted, eligible,
 * within outstanding), so the first check that fails is the budget check. Throws Conflict when no such
 * settlement exists for this round (nothing to overspend).
 */
export function planOverBudget(snapshot: RoundSnapshot): OverBudgetPlan {
  const totalDebt = snapshot.invoices.reduce((s, i) => s + (i.data.status === InvoiceStatus.Accepted ? i.data.outstanding : 0n), 0n);
  const inflated: RoundSnapshot = {
    ...snapshot,
    memberRounds: snapshot.memberRounds.map((mr) => ({
      ...mr,
      data: { ...mr.data, budget: inflatedBudget(mr.data.budget, totalDebt) },
    })),
  };
  const plan = planSettlement(inflated);
  const real = new Map(snapshot.memberRounds.map((mr) => [mr.data.member, mr.data.budget]));
  const deficits = Object.entries(plan.result.nets)
    .filter(([member, net]) => net < -(real.get(member as Address) ?? 0n))
    .map(([member, net]) => ({ member: member as Address, net, budget: real.get(member as Address) ?? 0n }));
  if (plan.args.legs.length === 0 || deficits.length === 0) {
    throw new Conflict("ATTACK_NOT_AVAILABLE", "no settlement exceeds the budgets of this round");
  }
  return { plan, deficits };
}

/** Accepted invoices of this cluster that the eligibility delay still keeps out of the round (cutoff = round opening). */
export function ineligibleInvoices(snapshot: RoundSnapshot) {
  const cutoff = snapshot.round.data.cutoffTs;
  const delay = snapshot.cluster.data.eligibilityDelayS;
  const participants = new Set(snapshot.memberRounds.map((mr) => mr.data.member));
  return snapshot.invoices
    .filter(
      (i) =>
        i.data.cluster === snapshot.round.data.cluster &&
        i.data.status === InvoiceStatus.Accepted &&
        i.data.acceptedAt + delay > cutoff &&
        i.data.outstanding >= CENT_UNITS &&
        participants.has(i.data.debtor) &&
        participants.has(i.data.seller),
    )
    .sort((a, b) => compareAddresses(a.address, b.address));
}

/** One leg on the newest-sorted ineligible invoice: settle_round reaches NotYetEligible before any other check about it. */
export function planIneligible(snapshot: RoundSnapshot): { args: SettleArgs; invoice: Address } {
  const [pick] = ineligibleInvoices(snapshot);
  if (!pick) {
    throw new Conflict("ATTACK_NOT_READY", "no invoice inside the eligibility delay: create one first");
  }
  const mrOf = new Map(snapshot.memberRounds.map((mr) => [mr.data.member, mr.address]));
  const debtorMr = mrOf.get(pick.data.debtor);
  const sellerMr = mrOf.get(pick.data.seller);
  if (!debtorMr || !sellerMr) throw new Conflict("ATTACK_NOT_READY", "the invoice's parties have no MemberRound in this round");
  const memberRounds = [debtorMr, sellerMr].sort(compareAddresses);
  return {
    invoice: pick.address,
    args: {
      memberRounds,
      invoices: [pick.address],
      legs: [
        {
          debtorMrIndex: memberRounds.indexOf(debtorMr),
          sellerMrIndex: memberRounds.indexOf(sellerMr),
          x: pick.data.outstanding,
        },
      ],
    },
  };
}

/** Attacks are only meaningful once funding has closed and before the settle window ends (plan 1.4: the time checks come first). */
function requireSettleWindow(snapshot: RoundSnapshot, now: bigint): void {
  const r = snapshot.round.data;
  if (r.state !== RoundState.Funding) throw new Conflict("ATTACK_NOT_READY", "the round is no longer in Funding");
  if (now < r.fundingDeadline) throw new Conflict("ATTACK_NOT_READY", `funding closes in ${r.fundingDeadline - now} s`);
  if (now >= r.settleDeadline) throw new Conflict("ATTACK_NOT_READY", "the settle window has passed");
}

export async function stageAttack(deps: AttackDeps, req: AttackRequest): Promise<AttackOutcome> {
  const { rpc, solver, relayer } = deps;
  let snapshot: RoundSnapshot;
  try {
    snapshot = await rpc.snapshot(req.round);
  } catch (e) {
    throw new BadRequest(e instanceof Error ? e.message : String(e));
  }
  const r = snapshot.round.data;
  // The cluster token proves the caller created this cluster; the round must belong to it.
  if (r.cluster !== req.cluster) throw new BadRequest("round does not belong to this cluster");
  if (snapshot.cluster.data.operator !== deps.operator) throw new BadRequest("cluster is not run by the sandbox operator");
  if (r.solver !== solver.address) throw new BadRequest("round was not opened with the sandbox solver");
  requireSettleWindow(snapshot, await rpc.chainTime());

  const args = req.scenario === "overbudget" ? planOverBudget(snapshot).plan.args : planIneligible(snapshot).args;
  const blockhash = await rpc.blockhash();
  const wire = getBase64EncodedWireTransaction(
    await buildSettleTransaction({
      plan: { args },
      solver,
      relayer,
      cluster: req.cluster,
      round: req.round,
      blockhash,
      cuLimit: SIMULATION_CU_LIMIT,
    }),
  );

  const sim = await rpc.simulate(wire);
  const code = customErrorCode(sim.err);
  const name = code === null ? null : unknotErrorName(code);
  if (name !== EXPECTED_ERROR[req.scenario]) {
    // Never send this: a successful simulation means the transaction would really settle the round.
    throw new RelayRejection(
      "SIMULATION_FAILED",
      sim.err ? `the attack was refused with ${name ?? "an unexpected error"}, not ${EXPECTED_ERROR[req.scenario]}` : "the attack transaction would have succeeded; it was not sent",
      409,
      { err: sim.err, logs: sim.logs },
    );
  }
  if (!req.record) return { scenario: req.scenario, error: name, logs: [...sim.logs], signature: null };

  const sent = await rpc.sendRecorded(wire);
  const landed = customErrorCode(sent.err);
  if (landed !== code) {
    throw new RelayRejection("SEND_FAILED", "the recorded transaction did not fail the way its simulation did", 502, { signature: sent.signature, err: sent.err });
  }
  return { scenario: req.scenario, error: name, logs: [...sim.logs], signature: sent.signature };
}
