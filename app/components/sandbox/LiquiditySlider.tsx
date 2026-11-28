"use client";

import { useT } from "@/components/LanguageProvider";

// DESIGN §7.9. A thin rail from 0 to 50 % with a tick every 5 %, a 14 px square handle and two big figures:
// Debt closed and Cash used. At every position the solver runs in this browser (packages/solver through
// simulateLiquidity); nothing is written on-chain and the screen says so.

import { simulateLiquidity, SLIDER_MAX_PERCENT } from "@unknot/client";
import { useId, useMemo, useState } from "react";
import { formatUnits } from "@/lib/format";
import type { LiquidityBase } from "@/lib/sandbox/liquidity";
import { CountingAmount } from "./CountingAmount";

const TICKS = Array.from({ length: SLIDER_MAX_PERCENT / 5 + 1 }, (_, i) => i * 5);
const HANDLE_PX = 14;

export function LiquiditySlider({ base }: { base: LiquidityBase }) {
  const t = useT();
  const id = useId();
  const [percent, setPercent] = useState(0);

  const total = useMemo(() => base.invoices.reduce((s, i) => s + i.outstanding, 0n), [base]);
  const point = useMemo(() => {
    try {
      return simulateLiquidity(base.members, base.invoices, percent);
    } catch {
      return null; // a solver failure is shown as "—", never as a made-up figure
    }
  }, [base, percent]);
  const budgetTotal = point ? Object.values(point.budgets).reduce((s, b) => s + b, 0n) : null;

  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-5" data-testid="liquidity">
      <div className="flex items-start justify-between gap-6">
        <div>
          <h2 id={`${id}-h`} className="font-serif text-h2">{t("What more cash would close")}</h2>
          <p className="mt-1 text-small text-ink-muted">
            {t("Every member brings")}{" "} <span className="font-mono tabular-nums" data-testid="slider-percent">{percent}%</span>{" "}{t("of what it owes.")}{" "}
            {base.basis === "round-start"
              ? t("Calculated on the debt as it stood when this round began.")
              : t("Calculated on the debt outstanding now; this round's own figures could not be read.")}
          </p>
        </div>
        <p className="shrink-0 border border-dashed border-ink-muted px-3 py-1 text-label font-semibold uppercase tracking-[0.08em] text-ink-muted" data-testid="simulation-badge">
          {t("Simulation — nothing is written on-chain")}
        </p>
      </div>

      {/* Inset by 12 px so the half-width of the "0%" and "50%" labels stays inside the section. */}
      <div className="flex flex-col gap-1 px-3">
        <input
          type="range"
          className="liquidity-range"
          min={0}
          max={SLIDER_MAX_PERCENT}
          step={1}
          value={percent}
          onChange={(e) => setPercent(Number(e.target.value))}
          aria-label={t("Cash budget as a share of each member's debt, in percent")}
          aria-valuetext={t("{0} percent", percent)}
          data-testid="slider"
        />
        <div className="relative h-8" aria-hidden="true">
          {TICKS.map((t) => (
            <span
              key={t}
              className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
              style={{ left: `calc(${HANDLE_PX / 2}px + (100% - ${HANDLE_PX}px) * ${t / SLIDER_MAX_PERCENT})` }}
            >
              <span className="h-1.5 w-px bg-ink" />
              <span className="font-mono text-mono-small text-ink-muted">{t}%</span>
            </span>
          ))}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-8">
        <div>
          <dt className="text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">{t("Debt closed")}</dt>
          <dd className="font-serif text-[3.375rem] leading-[3.75rem] font-semibold figures opsz-display">
            <CountingAmount units={point?.closed ?? null} ms={250} testId="slider-closed" />
          </dd>
          <dd className="text-small text-ink-muted">
            {t("of")} <span className="font-mono tabular-nums">{formatUnits(total)}</span> {t("outstanding")}
          </dd>
        </div>
        <div>
          <dt className="text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">{t("Cash used")}</dt>
          <dd className="font-serif text-[3.375rem] leading-[3.75rem] font-semibold figures opsz-display">
            <CountingAmount units={point?.cashUsed ?? null} ms={250} testId="slider-cash" />
          </dd>
          <dd className="text-small text-ink-muted">
            {t("of")} <span className="font-mono tabular-nums">{formatUnits(budgetTotal)}</span>{" "}{t("brought in")}
          </dd>
        </div>
      </dl>
    </section>
  );
}
