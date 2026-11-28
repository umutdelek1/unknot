// Budget rules of POST /api/sandbox/fund (plan section 6b, "Tur 2 bütçesi"). Pure functions, no I/O. Server only.
//
// The faucet may mint tEURC into a member's ops-key token account only up to a cap:
//   min(100,000 tEURC, what the member still owes as debtor on chain).
// A budget above its cap is refused, not silently reduced, and every amount is a whole cent.

import { CENT } from "@unknot/solver";
import { BadRequest } from "./http.ts";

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
