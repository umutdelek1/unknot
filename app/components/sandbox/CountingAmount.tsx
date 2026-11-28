"use client";

import { formatEuros, unitsToEuros } from "@/lib/format";
import { useCountUp } from "@/lib/useCountUp";

/**
 * A figure that counts to its value (DESIGN §9, 600 ms for the big figure, 250 ms for the slider's). `null` prints "—".
 * The exact value is exposed as data-units.
 */
export function CountingAmount({
  units,
  className,
  ms = 600,
  testId = "figure",
}: {
  units: bigint | null;
  className?: string;
  ms?: number;
  testId?: string;
}) {
  const target = units === null ? null : unitsToEuros(units);
  const shown = useCountUp(target, ms);
  const text = shown === null ? formatEuros(null) : formatEuros(shown === target ? shown : Math.round(shown));
  return (
    <span className={className} data-testid={testId} data-units={units === null ? "" : units.toString()}>
      {text}
    </span>
  );
}
