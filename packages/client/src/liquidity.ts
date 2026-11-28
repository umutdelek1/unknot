// Budgets for a round and the liquidity slider (SPEC "Sürgü için test vektörleri", DESIGN §7.9).
// Pure functions of chain data; the slider is a simulation, nothing here writes anywhere.

import { CENT, solve, type SolverInvoice } from "@unknot/solver";
import { InvoiceStatus, type Invoice } from "./generated/index.ts";
import type { Keyed } from "./round-input.ts";

/** Slider range in percent of each member's debt. */
export const SLIDER_MAX_PERCENT = 50;
/** Default budget of a funded round: this share of each member's remaining debt. */
export const DEFAULT_BUDGET_PERCENT = 10;

/** Rounds `units` down to a whole cent (the solver and the program work in cents). */
export function floorToCent(units: bigint): bigint {
  return units - (units % CENT);
}

/** `percent`% of `debt`, in whole cents. */
export function budgetAtPercent(debt: bigint, percent: number): bigint {
  if (!Number.isInteger(percent) || percent < 0) throw new RangeError("percent must be a non-negative integer");
  return floorToCent((debt * BigInt(percent)) / 100n);
}

/** What each member still owes as debtor over accepted invoices with something outstanding. */
export function memberDebts(invoices: readonly Keyed<Invoice>[]): Map<string, bigint> {
  const debts = new Map<string, bigint>();
  for (const { data: inv } of invoices) {
    if (inv.status !== InvoiceStatus.Accepted || inv.outstanding <= 0n) continue;
    debts.set(inv.debtor, (debts.get(inv.debtor) ?? 0n) + inv.outstanding);
  }
  return debts;
}

/** Default budget of every member: DEFAULT_BUDGET_PERCENT of its remaining debt. The same function runs in the UI and on the server. */
export function defaultBudgets(members: readonly string[], invoices: readonly Keyed<Invoice>[]): Map<string, bigint> {
  const debts = memberDebts(invoices);
  return new Map(members.map((m) => [m, budgetAtPercent(debts.get(m) ?? 0n, DEFAULT_BUDGET_PERCENT)]));
}

export interface LiquidityPoint {
  percent: number;
  /** Budget per member at this percent. */
  budgets: Record<string, bigint>;
  /** Σx: debt a single round closes. */
  closed: bigint;
  /** Σ max(net, 0): cash that moves through the vault. */
  cashUsed: bigint;
}

/**
 * One round from this position with every member's budget set to `percent`% of its debt. The slider is a
 * simulation over all invoices: the single-transaction limit of six invoices does not apply.
 */
export function simulateLiquidity(members: readonly string[], invoices: readonly SolverInvoice[], percent: number): LiquidityPoint {
  const debts = new Map<string, bigint>();
  for (const inv of invoices) debts.set(inv.debtor, (debts.get(inv.debtor) ?? 0n) + inv.outstanding);
  const budgets: Record<string, bigint> = {};
  for (const m of members) budgets[m] = budgetAtPercent(debts.get(m) ?? 0n, percent);
  const result = solve({ members: [...members], invoices: [...invoices], budgets, maxInvoices: Infinity });
  return { percent, budgets, closed: result.closed, cashUsed: result.cashUsed };
}
