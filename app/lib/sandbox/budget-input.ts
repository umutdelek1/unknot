// Budget fields of the next-round screen: text in euros ↔ 6-decimal base units. Pure functions.

const UNITS_PER_EUR = 1_000_000n;
const UNITS_PER_CENT = 10_000n;

/** "8500", "8500.5", "8,500.50" → base units; null when it is not a euro amount with at most two decimals. */
export function parseEuroInput(text: string): bigint | null {
  const t = text.trim().replace(/,/g, "");
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return null;
  const cents = BigInt(m[1]!) * 100n + BigInt((m[2] ?? "").padEnd(2, "0") || "0");
  return cents * UNITS_PER_CENT;
}

/** Base units (whole cents) → "8500" or "8500.50", for an input field. */
export function toEuroInput(units: bigint): string {
  const cents = units / UNITS_PER_CENT;
  const whole = cents / 100n;
  const frac = cents % 100n;
  return frac === 0n ? whole.toString() : `${whole}.${frac.toString().padStart(2, "0")}`;
}

export { UNITS_PER_EUR };

/** The faucet's per-member ceiling (plan section 6b); the server enforces it, the screen only warns early. */
export const MAX_BUDGET_UNITS = 100_000n * UNITS_PER_EUR;

/** What a member may bring: its remaining debt, at most the faucet ceiling. */
export function budgetCap(debt: bigint): bigint {
  return debt < MAX_BUDGET_UNITS ? debt : MAX_BUDGET_UNITS;
}
