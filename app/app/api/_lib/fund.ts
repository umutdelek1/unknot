// Budget rules of POST /api/sandbox/fund (plan section 6b, "Tur 2 bütçesi"). Pure functions, no I/O. Server only.
//
// The faucet may mint tEURC into a member's ops-key token account only up to a cap:
//   min(100,000 tEURC, what the member still owes as debtor on chain).
// A budget above its cap is refused, not silently reduced, and every amount is a whole cent.

import { CENT } from "@unknot/solver";
import { BadRequest, Conflict } from "./http.ts";
import { MAX_SANDBOX_MEMBERS } from "./sandbox-limits.ts";

/** Plan section 6b: at most 100,000 tEURC per member (6 decimals). */
export const MAX_BUDGET_PER_MEMBER = 100_000n * 1_000_000n;

export interface FundMember {
  /** Member account address. */
  member: string;
  /** Ops key: the owner of the token account that gets the budget. */
  opsKey: string;
  /** What the member still owes as debtor, from chain. */
  debt: bigint;
}

export function budgetCap(debt: bigint): bigint {
  return debt < MAX_BUDGET_PER_MEMBER ? debt : MAX_BUDGET_PER_MEMBER;
}

const AMOUNT = /^\d{1,15}$/;

/**
 * The amount to mint per member. `requested` maps member address → base units as a decimal string; when it is
 * absent the chain-derived `defaults` apply. Unknown members, malformed amounts, fractions of a cent and amounts
 * above the cap are refused. Only members with a positive amount are returned.
 */
export function resolveBudgets(
  members: readonly FundMember[],
  requested: unknown,
  defaults: ReadonlyMap<string, bigint>,
): { member: FundMember; amount: bigint }[] {
  let wanted: Map<string, bigint>;
  if (requested === undefined) {
    wanted = new Map(defaults);
  } else {
    if (typeof requested !== "object" || requested === null || Array.isArray(requested)) throw new BadRequest('"budgets" must be an object');
    wanted = new Map();
    const known = new Set(members.map((m) => m.member));
    for (const [key, value] of Object.entries(requested)) {
      if (!known.has(key)) throw new BadRequest(`${key} is not a member of this cluster`);
      if (typeof value !== "string" || !AMOUNT.test(value)) throw new BadRequest(`budget of ${key} must be a decimal string of base units`);
      wanted.set(key, BigInt(value));
    }
  }
  const out: { member: FundMember; amount: bigint }[] = [];
  for (const m of members) {
    const amount = wanted.get(m.member) ?? 0n;
    if (amount === 0n) continue;
    if (amount % CENT !== 0n) throw new BadRequest(`budget of ${m.member} must be a whole number of cents`);
    const cap = budgetCap(m.debt);
    if (amount > cap) throw new BadRequest(`budget of ${m.member} is above its cap of ${cap} base units`);
    out.push({ member: m, amount });
  }
  return out;
}

/** A member's ops-key token account for the sandbox mint, as read from chain. */
export interface OpsAccount {
  member: string;
  exists: boolean;
  /** Token amount; 0 when the account does not exist. */
  amount: bigint;
  /** The account does not exist but its address has a transaction history: it existed and was closed. */
  closedBefore: boolean;
}

/**
 * "Once per round" (security review 2, H-1). The ops keys live in the visitor's browser, so the visitor can empty and
 * close these accounts; a closed account would make the relayer pay its rent again on the next request, and the
 * closing owner takes that rent. So:
 *   - an account that still holds tokens means this round was funded already (AlreadyFunded);
 *   - an account that was closed is never created again by the faucet (AccountClosed);
 *   - a sandbox cluster has at most MAX_SANDBOX_MEMBERS members to fund.
 * Accounts emptied by deposit_budget stay open, so later rounds are funded as before.
 */
export function checkOnceThisRound(accounts: readonly OpsAccount[], round: bigint): void {
  if (accounts.length > MAX_SANDBOX_MEMBERS) {
    throw new BadRequest(`a sandbox cluster has at most ${MAX_SANDBOX_MEMBERS} members`);
  }
  if (accounts.some((a) => a.exists && a.amount > 0n)) throw new Conflict("AlreadyFunded", `round ${round} has been funded already`);
  const closed = accounts.find((a) => !a.exists && a.closedBefore);
  if (closed) {
    throw new Conflict("AccountClosed", `the ops token account of ${closed.member} was closed; the sandbox does not pay for it again`);
  }
}
