// Program error names as docs/SPEC.md lists them (the UI shows errors by name).

import * as generated from "./generated/errors/unknot.ts";

const PREFIX = "UNKNOT_ERROR__";
const names = new Map<number, string>();
for (const [key, value] of Object.entries(generated)) {
  if (key.startsWith(PREFIX) && typeof value === "number") {
    const pascal = key
      .slice(PREFIX.length)
      .toLowerCase()
      .split("_")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join("");
    names.set(value, pascal);
  }
}

/** "BudgetDeficit" for 6023 etc.; null for codes the program does not define. */
export function unknotErrorName(code: number): string | null {
  return names.get(code) ?? null;
}

/** Custom error code from a transaction error such as `{ InstructionError: [0, { Custom: 6023 }] }`. */
export function customErrorCode(err: unknown): number | null {
  if (typeof err !== "object" || err === null || !("InstructionError" in err)) return null;
  const ie = (err as { InstructionError: unknown }).InstructionError;
  if (!Array.isArray(ie)) return null;
  const detail = ie[1] as unknown;
  if (typeof detail === "object" && detail !== null && "Custom" in detail) {
    const c = (detail as { Custom: unknown }).Custom;
    return typeof c === "number" ? c : typeof c === "bigint" ? Number(c) : null;
  }
  return null;
}
