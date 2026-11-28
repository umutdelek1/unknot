"use client";

import { useT } from "@/components/LanguageProvider";

import { cx } from "@/lib/cx";
import { formatClock } from "@/lib/format";
import { TxLink } from "./LedgerTable";

// DESIGN §7.6. Five steps as notes in a ledger's margin: I. Open → V. Claim.
// Done = green-ink with clock and tx link; active = ink with a 2 px ink bar on the left; ahead = ink-faint.

const STEPS = [
  { numeral: "I.", name: "Open" },
  { numeral: "II.", name: "Fund" },
  { numeral: "III.", name: "Solve" },
  { numeral: "IV.", name: "Settle" },
  { numeral: "V.", name: "Claim" },
] as const;

export interface RoundRailStep {
  /** Unix seconds the step was completed, read from chain. */
  time?: number | null;
  txSig?: string | null;
}

export interface RoundRailProps {
  /** Index of the active step (0–4). Steps before it are done. 5 or more = all steps done. `null` = unknown. */
  current: number | null;
  steps?: RoundRailStep[];
}

export function RoundRail({ current, steps = [] }: RoundRailProps) {
  const t = useT();
  return (
    <nav aria-label={t("Round progress")}>
      <ol className="flex flex-col">
        {STEPS.map((step, i) => {
          const state = current === null ? "ahead" : i < current ? "done" : i === current ? "active" : "ahead";
          const info = steps[i];
          return (
            <li
              key={step.name}
              aria-current={state === "active" ? "step" : undefined}
              className={cx(
                "border-l-2 py-3 pl-4",
                state === "active" ? "border-ink text-ink" : "border-transparent",
                state === "done" && "text-green-ink",
                state === "ahead" && "text-ink-faint",
              )}
            >
              <p className="flex items-baseline gap-2">
                <span className="w-9 font-serif text-h3 font-medium">{step.numeral}</span>
                <span className="text-body font-medium">{t(step.name)}</span>
                <span className="sr-only">{state === "done" ? t("(done)") : state === "active" ? t("(current)") : t("(upcoming)")}</span>
              </p>
              {state === "done" && (
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 pl-11 font-mono text-mono-small text-ink-muted">
                  <span>{formatClock(info?.time ?? null)}</span>
                  <TxLink sig={info?.txSig ?? null} />
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
