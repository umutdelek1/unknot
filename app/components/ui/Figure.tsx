"use client";

import type { ElementType } from "react";
import { cx } from "@/lib/cx";
import { EM_DASH, formatEuros, formatUnits, unitsToEuros } from "@/lib/format";
import { useCountUp } from "@/lib/useCountUp";

// PLAN A.3. A figure is the image: Fraunces, lining tabular numerals, the euro sign small and raised.
// The box height is fixed per size, so an unread figure ("—") occupies the same space as the figure it stands for.

export type FigureSize = "hero" | "figure" | "sm";

const SIZE: Record<FigureSize, string> = {
  hero: "h-[104px] text-figure-hero max-[1360px]:h-[92px] max-[1360px]:text-[6rem] max-[1360px]:leading-[5.75rem] max-lg:h-16 max-lg:text-[4rem] max-lg:leading-[4rem]",
  figure: "h-[88px] text-figure max-md:h-16 max-md:text-[3.5rem] max-md:leading-[4rem]",
  sm: "h-[60px] text-figure-sm max-md:h-12 max-md:text-[2.5rem] max-md:leading-[3rem]",
};

export interface FigureProps {
  /** 6-decimal units. `null` prints "—" in `ink-faint`. */
  units: bigint | null;
  size: FigureSize;
  /** Counts to its value instead of jumping. */
  count?: boolean;
  /** Count duration in ms (default 600; the slider's figures use 250). */
  ms?: number;
  /** Skip the count (the value is shown at once). */
  instant?: boolean;
  /** Rendered element; a `p` where the figure stands alone. */
  as?: ElementType;
  testId?: string;
  className?: string;
}

/** Splits "€1,234", "−€1,234" into the sign, the currency symbol and the digits. */
export function splitCurrency(text: string): { sign: string; symbol: string; digits: string } | null {
  const match = /^(−?)(€)(.*)$/.exec(text);
  return match ? { sign: match[1], symbol: match[2], digits: match[3] } : null;
}

export function Figure({ units, size, count = false, ms, instant = false, as: Tag = "span", testId, className }: FigureProps) {
  const target = units === null ? null : unitsToEuros(units);
  // The hook is cheap when not counting: it returns the target at once.
  const shown = useCountUp(target, ms, instant || !count);
  const text =
    units === null
      ? EM_DASH
      : count
        ? formatEuros(shown === null ? null : shown === target ? shown : Math.round(shown))
        : formatUnits(units);
  const parts = splitCurrency(text);

  return (
    <Tag
      className={cx("block font-serif opsz-144 figures whitespace-nowrap", SIZE[size], units === null && "text-ink-faint", className)}
      data-testid={testId}
      data-units={units === null ? "" : units.toString()}
    >
      {parts ? (
        <>
          {parts.sign}
          <span className="figure-currency">{parts.symbol}</span>
          {parts.digits}
        </>
      ) : (
        text
      )}
    </Tag>
  );
}
