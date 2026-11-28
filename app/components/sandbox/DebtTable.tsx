"use client";

import { useT } from "@/components/LanguageProvider";

import { Monogram } from "@/components/ui";
import { EM_DASH, formatUnits, initials } from "@/lib/format";
import { cx } from "@/lib/cx";

export interface DebtTableProps {
  names: string[];
  /** cells[d][s]: what names[d] owes names[s]. */
  cells: bigint[][];
}

const CELL = "h-8 px-3 text-right align-middle font-mono text-mono tabular-nums whitespace-nowrap";

/** Static debt table (SPEC "statik grafik"): who owes whom, from outstanding on accepted invoices, with totals. */
export function DebtTable({ names, cells }: DebtTableProps) {
  const t = useT();
  const rowTotals = cells.map((row) => row.reduce((a, b) => a + b, 0n));
  const colTotals = names.map((_, s) => cells.reduce((a, row) => a + row[s]!, 0n));
  const grand = rowTotals.reduce((a, b) => a + b, 0n);
  return (
    <div className="overflow-x-auto rounded-card border border-rule bg-paper-raised">
      <table className="w-full border-collapse text-small" data-testid="debt-table">
        <caption className="sr-only">{t("Who owes whom, by accepted invoices outstanding")}</caption>
        <thead>
          <tr className="border-b border-ink text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">
            <th scope="col" className="h-8 px-3 text-left">{t("Owes ↓ · Owed →")}</th>
            {names.map((n) => (
              <th key={n} scope="col" title={n} className="h-8 px-3 text-right">
                {initials(n)}
              </th>
            ))}
            <th scope="col" className="h-8 px-3 text-right">{t("Total")}</th>
          </tr>
        </thead>
        <tbody>
          {names.map((n, d) => (
            <tr key={n} className="border-b border-rule">
              <th scope="row" className="h-8 px-3 text-left font-normal">
                <span className="flex items-center gap-2">
                  <Monogram name={n} className="size-6! text-label!" />
                  <span className="max-w-40 truncate">{n}</span>
                </span>
              </th>
              {cells[d]!.map((v, s) => (
                <td key={s} className={cx(CELL, v === 0n && "text-ink-faint")}>
                  {v === 0n ? "·" : formatUnits(v)}
                </td>
              ))}
              <td className={cx(CELL, "font-medium")}>{formatUnits(rowTotals[d]!)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" className="h-8 px-3 text-left text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">{t("Total")}</th>
            {colTotals.map((v, s) => (
              <td key={s} className={cx(CELL, "font-medium")}>{formatUnits(v)}</td>
            ))}
            <td className={cx(CELL, "font-medium text-ink")}>{names.length ? formatUnits(grand) : EM_DASH}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
