"use client";

import { useLanguage, useT } from "@/components/LanguageProvider";
import type { Translate } from "@/lib/i18n";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { EM_DASH, formatCountdown, formatDate, formatUnits, shortKey } from "@/lib/format";
import { cx } from "@/lib/cx";
import { useCountdown } from "@/lib/useCountdown";
import { Stamp } from "./Stamp";

// DESIGN §7.3. A paper slip with a torn (scalloped) top edge.
// Status: Created · Accepted · Eligible in m:ss · Vetoed · Settled (stamped) · Partially settled.

export type InvoiceStatus = "created" | "accepted" | "eligible" | "vetoed" | "settled" | "partial";

export interface InvoiceSlipProps {
  invoiceNo: string | null;
  seller: string | null;
  debtor: string | null;
  /** Invoice amount, 6-decimal units. */
  amount: bigint | null;
  /** Amount still open after a partial settlement; shown under the amount when status is "partial". */
  remaining?: bigint | null;
  /** ISO date or unix seconds. */
  dueDate: string | number | null;
  daysOverdue: number | null;
  /** UBL hash as hex. Shortened on screen. */
  ublHash: string | null;
  status: InvoiceStatus;
  /** Seconds until the invoice becomes eligible (status "eligible"). Counts down live. */
  eligibleInSeconds?: number | null;
  /** Stagger position when several slips settle together (90 ms apart). */
  stampIndex?: number;
  /** After a file drop: fields appear one by one, 40 ms apart (DESIGN §7.13). */
  writeIn?: boolean;
  className?: string;
}

const WRITE_STEP_SECONDS = 0.04;

export function InvoiceSlip(props: InvoiceSlipProps) {
  const t = useT();
  const { language } = useLanguage();
  const { invoiceNo, seller, debtor, amount, remaining, dueDate, daysOverdue, ublHash, status, stampIndex = 0, writeIn = false } = props;
  const reduce = useReducedMotion();
  const vetoed = status === "vetoed";
  const settled = status === "settled";

  return (
    <motion.article
      aria-label={t("Invoice {0}", invoiceNo ?? EM_DASH)}
      className={cx("slip-edge flex flex-col bg-rule-strong", props.className)}
      // §7.4: the slip is pushed 2 px down when the stamp lands (the stamp reaches full size at 180 ms).
      animate={settled && !reduce ? { y: [0, 0, 2, 0] } : { y: 0 }}
      transition={settled && !reduce ? { duration: 0.3, times: [0, 0.4, 0.6, 1], delay: stampIndex * 0.09 } : { duration: 0 }}
    >
      <div className="slip-edge relative m-px flex-1 bg-paper-raised px-5 pb-5 pt-7">
        <div className="flex items-start justify-between gap-4">
          <Field i={0} on={writeIn}>
            <p className="text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">{t("Invoice")}</p>
            <p className="font-mono text-mono">{invoiceNo ?? EM_DASH}</p>
          </Field>
          <Field i={1} on={writeIn} className="text-right">
            <StatusText status={status} eligibleInSeconds={props.eligibleInSeconds} />
          </Field>
        </div>

        <Field i={2} on={writeIn} className="mt-4 grid grid-cols-[1fr_auto_1fr] items-start gap-2 text-small">
          <span className={cx("min-w-0 break-words", vetoed && "line-through")}>{seller ?? EM_DASH}</span>
          <svg width="28" height="8" viewBox="0 0 28 8" fill="none" stroke="currentColor" className="mt-1.5 shrink-0 text-ink-muted" aria-label="to" role="img">
            <path d="M0 4H27M23.5 1L27 4L23.5 7" strokeWidth="1" />
          </svg>
          <span className={cx("min-w-0 break-words", vetoed && "line-through")}>{debtor ?? EM_DASH}</span>
        </Field>

        <Field i={3} on={writeIn} className="relative mt-4">
          <p className={cx("font-serif text-h2 figures", vetoed && "text-ink-muted line-through")}>{formatUnits(amount)}</p>
          {status === "partial" && (
            <p className="font-mono text-mono tabular-nums text-green-ink">{formatUnits(remaining ?? null)} remaining</p>
          )}
          {settled && (
            <div className="pointer-events-none absolute -top-3 right-0">
              <Stamp kind="settled" index={stampIndex} />
            </div>
          )}
        </Field>

        <Field i={4} on={writeIn} className="mt-1 text-small text-ink-muted">
          <p>
            {t("Due")}{" "} {formatDate(dueDate, language)}
            {daysOverdue !== null && <> · {overdueText(daysOverdue, t)}</>}
          </p>
        </Field>

        <Field i={5} on={writeIn} className="mt-4 border-t border-dashed border-rule-strong pt-3">
          <p className="font-mono text-mono-small text-ink-faint" title={ublHash ?? undefined}>
            UBL {shortKey(ublHash)}
          </p>
        </Field>

      </div>
    </motion.article>
  );
}

function overdueText(days: number, t: Translate): string {
  if (days <= 0) return t("not overdue");
  return t("{0} {1} overdue", days, t(days === 1 ? "day" : "days"));
}

function StatusText({ status, eligibleInSeconds }: { status: InvoiceStatus; eligibleInSeconds?: number | null }) {
  const t = useT();
  const left = useCountdown(status === "eligible" ? eligibleInSeconds : null);
  switch (status) {
    case "created":
      return <p className="text-small font-medium text-ink-muted">{t("Created")}</p>;
    case "accepted":
      return <p className="text-small font-medium text-ink">{t("Accepted")}</p>;
    case "eligible":
      return (
        <p className="text-small font-medium text-amber-ink">
          {left === null ? t("Eligible in —") : left > 0 ? <>{t("Eligible in")}{" "}<span className="font-mono tabular-nums">{formatCountdown(left)}</span></> : t("Eligible")}
        </p>
      );
    case "vetoed":
      return <p className="text-small font-medium text-ink-muted line-through">{t("Vetoed")}</p>;
    case "settled":
      return <p className="text-small font-medium text-green-ink">{t("Settled")}</p>;
    case "partial":
      return <p className="text-small font-medium text-green-ink">{t("Partially settled")}</p>;
  }
}

/** One field of the slip; with `on`, it is "written in" 40 ms after the previous one. */
function Field({ i, on, className, children }: { i: number; on: boolean; className?: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  if (!on || reduce) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.12, delay: i * WRITE_STEP_SECONDS, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
