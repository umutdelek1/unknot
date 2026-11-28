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

const CELL = "h-9 px-2 text-right align-middle font-mono text-mono-small tabular-nums whitespace-nowrap";

/** Static debt table (SPEC "statik grafik"): who owes whom, from outstanding on accepted invoices, with totals. */
export function DebtTable({ names, cells }: DebtTableProps) {
  const t = useT();
  const rowTotals = cells.map((row) => row.reduce((a, b) => a + b, 0n));
  const colTotals = names.map((_, s) => cells.reduce((a, row) => a + row[s]!, 0n));
  const grand = rowTotals.reduce((a, b) => a + b, 0n);
  return (
    <div className="relative overflow-x-auto overscroll-x-contain rounded-card border border-rule bg-paper-raised shadow-slip">
      <table className="w-full min-w-[40.75rem] table-fixed border-collapse text-small" data-testid="debt-table">
        <caption className="sr-only">{t("Who owes whom, by accepted invoices outstanding")}</caption>
        <colgroup>
          <col className="w-[10rem]" />
          {names.map((n) => (
            <col key={n} className="w-[5rem]" />
          ))}
          <col className="w-[5.75rem]" />
        </colgroup>
        <thead>
          <tr className="border-b border-ink text-colhead uppercase text-ink-muted">
            <th scope="col" className="h-9 px-3 text-left">{t("Owes ↓ · Owed →")}</th>
            {names.map((n) => (
              <th key={n} scope="col" title={n} className="h-9 px-2 text-right">
                {initials(n)}
              </th>
            ))}
            <th scope="col" className="h-9 px-2 text-right">{t("Total")}</th>
          </tr>
        </thead>
        <tbody>
          {names.map((n, d) => (
            <tr key={n} className="border-b border-rule">
              <th scope="row" className="h-9 px-3 text-left font-normal">
                <span className="flex items-center gap-2">
                  <Monogram name={n} className="size-6! text-label!" />
                  <span className="min-w-0 truncate" title={n}>{n}</span>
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
          <tr className="border-t-[3px] border-double border-ink">
            <th scope="row" className="h-9 px-3 text-left text-colhead uppercase text-ink-muted">{t("Total")}</th>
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
