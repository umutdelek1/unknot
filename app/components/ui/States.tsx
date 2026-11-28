"use client";

import { useT } from "@/components/LanguageProvider";

import type { ReactNode } from "react";
import { cx } from "@/lib/cx";
import { useCountdown } from "@/lib/useCountdown";

// DESIGN §7.12. Empty, loading and RPC-error states. Red is never used here: it is reserved for program rejections.

/** Loading: ledger lines with a faint ink fill sweeping left to right (a skeleton, but on paper). */
export function LoadingLedger({ rows = 5, className }: { rows?: number; className?: string }) {
  const t = useT();
  return (
    <div role="status" aria-live="polite" className={cx("rounded-card border border-rule bg-paper-raised", className)}>
      <p className="px-4 pt-3 pb-2 text-small text-ink-muted">{t("Reading the ledger…")}</p>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="relative h-8 overflow-hidden border-t border-rule">
          <span
            aria-hidden="true"
            className="ledger-loading-ink absolute inset-y-0 left-0 w-full origin-left bg-ink/5"
            style={{ animationDelay: `${i * 120}ms` }}
          />
        </div>
      ))}
    </div>
  );
}

/** Empty: one left-aligned sentence and a secondary action. Not centred. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-4 py-8">
      <p className="text-body">{children}</p>
      {action}
    </div>
  );
}

/** C.4: one notice in the status dock: a slip on the desk, ink text, not red. */
export const DOCK_NOTICE =
  "dock-notice pointer-events-auto max-w-[40rem] rounded-card border border-rule-strong bg-paper-raised px-4 py-2.5 text-small text-ink shadow-lift";

/** RPC hiccup, shown in the status dock. Ink text, not red. */
export function RpcNotice({ retryInSeconds }: { retryInSeconds: number | null }) {
  const t = useT();
  const left = useCountdown(retryInSeconds);
  return (
    <div role="status" aria-live="polite" className={DOCK_NOTICE}>
      <p>
        {t("Devnet is slow to answer.")}{" "}
        {left === null || left <= 0 ? t("Retrying…") : <>{t("Retrying in")}{" "}<span className="font-mono tabular-nums">{left}s</span>.</>}
      </p>
    </div>
  );
}
