"use client";

import { formatEuros, unitsToEuros } from "@/lib/format";
import { useCountUp } from "@/lib/useCountUp";

/** A figure that counts to its value (DESIGN §9, 600 ms). `null` prints "—". The exact value is exposed as data-units. */
export function CountingAmount({ units, className }: { units: bigint | null; className?: string }) {
  const target = units === null ? null : unitsToEuros(units);
  const shown = useCountUp(target);
  const text = shown === null ? formatEuros(null) : formatEuros(shown === target ? shown : Math.round(shown));
  return (
    <span className={className} data-testid="figure" data-units={units === null ? "" : units.toString()}>
      {text}
    </span>
  );
}
