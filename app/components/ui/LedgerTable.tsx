"use client";

import { useLanguage, useT } from "@/components/LanguageProvider";

import { explorerTxUrl } from "@/lib/explorer";
import { cx } from "@/lib/cx";
import { EM_DASH, formatDate, formatUnits, shortKey } from "@/lib/format";
import { Stamp } from "./Stamp";

// DESIGN §7.5 and §5. The ledger: 32 px rows ruled with 1 px `rule`, header over a 1 px ink line,
// figures right-aligned in mono, and the stamp-red margin line at 40 % on the left edge.

export interface LedgerRow {
  id: string;
  /** ISO date or unix seconds. */
  date: string | number | null;
  invoice: string;
  seller: string;
  debtor: string;
  debit: bigint | null;
  credit: bigint | null;
  outstanding: bigint | null;
  /** Closed rows get a `green-wash` ground and a small SETTLED seal beside the outstanding amount. */
  settled?: boolean;
  /** Set when the row has just been settled: the seal presses in, `stampIndex × 90 ms` after the first. */
  stampIndex?: number;
  /** Transaction signature; shown shortened, linked to the Explorer (new tab). */
  txSig?: string | null;
}

const NUM = "text-right font-mono text-mono tabular-nums";
const CELL = "h-8 px-3 align-middle";

export function LedgerTable({ rows, caption }: { rows: LedgerRow[]; caption?: string }) {
  const { t, language } = useLanguage();
  return (
    <div className="relative overflow-x-auto overscroll-x-contain rounded-card border border-rule bg-paper-raised">
      {/* margin line */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-6 w-px bg-stamp-red/40" />
      <table className="w-full min-w-[56rem] border-collapse text-small">
        <caption className="sr-only">{caption ?? t("Ledger")}</caption>
        <thead>
          <tr className="border-b border-ink text-left text-colhead uppercase text-ink-muted">
            <th scope="col" className={cx(CELL, "pl-9")}>{t("Date")}</th>
            <th scope="col" className={CELL}>{t("Invoice")}</th>
            <th scope="col" className={CELL}>{t("Seller")}</th>
            <th scope="col" className={CELL}>{t("Debtor")}</th>
            <th scope="col" className={cx(CELL, "text-right")}>{t("Debit")}</th>
            <th scope="col" className={cx(CELL, "text-right")}>{t("Credit")}</th>
            <th scope="col" className={cx(CELL, "text-right")}>{t("Outstanding")}</th>
            <th scope="col" className={CELL}>{t("Tx")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={cx("border-b border-rule last:border-b-0", row.settled && "bg-green-wash")}>
              <td className={cx(CELL, "pl-9 whitespace-nowrap text-ink-muted")}>{formatDate(row.date, language)}</td>
              <td className={cx(CELL, "whitespace-nowrap font-mono text-mono-small")}>{row.invoice}</td>
              <td className={cx(CELL, "max-w-48 truncate")}>{row.seller}</td>
              <td className={cx(CELL, "max-w-48 truncate")}>{row.debtor}</td>
              <td className={cx(CELL, NUM, row.debit === null && "text-ink-faint")}>{formatUnits(row.debit)}</td>
              <td className={cx(CELL, NUM, row.credit === null && "text-ink-faint")}>{formatUnits(row.credit)}</td>
              <td className={cx(CELL, "whitespace-nowrap")}>
                <span className="flex items-center justify-end gap-3">
                  {row.settled && (
                    <Stamp kind="settled" size="sm" animated={row.stampIndex !== undefined} index={row.stampIndex} />
                  )}
                  <span
                    className={cx(
                      "font-mono text-mono tabular-nums",
                      row.outstanding === null ? "text-ink-faint" : row.settled ? "text-green-ink" : "text-ink",
                    )}
                  >
                    {formatUnits(row.outstanding)}
                  </span>
                </span>
              </td>
              <td className={cx(CELL, "whitespace-nowrap")}>
                <TxLink sig={row.txSig ?? null} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function TxLink({ sig }: { sig: string | null }) {
  const t = useT();
  if (!sig) return <span className="font-mono text-mono-small text-ink-faint">{EM_DASH}</span>;
  return (
    <a
      href={explorerTxUrl(sig)}
      target="_blank"
      rel="noopener noreferrer"
      className="whitespace-nowrap font-mono text-mono-small text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-ink"
      aria-label={t("Open transaction {0} in the Solana Explorer (new tab)", shortKey(sig))}
    >
      {shortKey(sig)} <span aria-hidden="true">↗</span>
    </a>
  );
}

