// Names of unknot's custom errors by code, read from the generated constants
// (UNKNOT_ERROR__WRONG_PAYOUT_ACCOUNT = 6026 -> "WrongPayoutAccount"). The names are
// the ones in docs/SPEC.md; the UI shows errors by these names.

import * as generated from "./generated/errors/unknot.ts";

const PREFIX = "UNKNOT_ERROR__";

const constants: [string, number][] = Object.entries(generated as Record<string, unknown>).flatMap(
  ([name, value]) => (name.startsWith(PREFIX) && typeof value === "number" ? [[name, value] as [string, number]] : []),
);

const names = new Map<number, string>(
  constants.map(([constant, code]) => [
      code,
      constant
        .slice(PREFIX.length)
        .toLowerCase()
        .replace(/(^|_)([a-z0-9])/g, (_, __, c: string) => c.toUpperCase()),
    ]),
);

/** "WrongPayoutAccount" for 6026; null when the code is not one of unknot's errors. */
export function unknotErrorName(code: number | bigint): string | null {
  return names.get(Number(code)) ?? null;
}
