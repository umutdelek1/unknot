"use client";

import { motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { cx } from "@/lib/cx";
import { useCountdown } from "@/lib/useCountdown";

// DESIGN §7.12. Empty, loading and RPC-error states. Red is never used here: it is reserved for program rejections.

/** Loading: ledger lines with a faint ink fill sweeping left to right (a skeleton, but on paper). */
export function LoadingLedger({ rows = 5, className }: { rows?: number; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <div role="status" aria-live="polite" className={cx("rounded-card border border-rule bg-paper-raised", className)}>
      <p className="px-4 pt-3 pb-2 text-small text-ink-muted">Reading the ledger…</p>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="relative h-8 overflow-hidden border-t border-rule">
          <motion.span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-full origin-left bg-ink/5"
            initial={{ scaleX: reduce ? 0.6 : 0 }}
            animate={{ scaleX: reduce ? 0.6 : 1 }}
            transition={reduce ? { duration: 0 } : { duration: 1.8, delay: i * 0.12, ease: "easeInOut", repeat: Infinity, repeatDelay: 0.4 }}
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

/** RPC hiccup: a `paper-sunk` strip across the top of the page. Ink text, not red. */
export function RpcNotice({ retryInSeconds }: { retryInSeconds: number | null }) {
  const left = useCountdown(retryInSeconds);
  return (
    <div role="status" aria-live="polite" className="bg-paper-sunk">
      <p className="mx-auto max-w-page px-6 py-2 text-small text-ink">
        Devnet is slow to answer.{" "}
        {left === null || left <= 0 ? "Retrying…" : <>Retrying in <span className="font-mono tabular-nums">{left}s</span>.</>}
      </p>
    </div>
  );
}
