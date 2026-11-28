"use client";

import { useLanguage } from "@/components/LanguageProvider";

import { localizeText, type MessageKey } from "@/lib/i18n";
import { TxLink } from "@/components/ui";
import { cx } from "@/lib/cx";
import type { SetupStep } from "@/lib/sandbox/setup";
import { useSandbox } from "./SandboxProvider";

const WORD: Record<Exclude<SetupStep["status"], "running">, MessageKey> = {
  pending: "Queued",
  done: "Done",
  failed: "Failed",
};

/** Every step of "Create new cluster", on ledger lines, each with its transaction once it has one. */
export function SetupProgress({ steps, open }: { steps: SetupStep[]; open: boolean }) {
  const { language, t } = useLanguage();
  const network = useSandbox().config?.network ?? "devnet";
  const done = steps.filter((s) => s.status === "done").length;
  return (
    <details open={open} className="rounded-card border border-rule bg-paper-raised" data-testid="setup-progress">
      <summary className="cursor-pointer px-4 py-3 text-small font-medium">
        {t("Setup ·")} {t("{0} of {1} steps done", done, steps.length)}
      </summary>
      <ol>
        {steps.map((step) => (
          <li key={step.id} data-step={step.id} data-status={step.status} className="flex min-h-8 items-center gap-4 border-t border-rule px-4 py-1 text-small">
            <span
              className={cx(
                "w-44 shrink-0 text-label font-semibold uppercase tracking-[0.08em]",
                step.status === "done" && "text-green-ink",
                step.status === "running" && "text-amber-ink",
                step.status === "pending" && "text-ink-faint",
                step.status === "failed" && "text-ink",
              )}
            >
              {step.status === "running" ? t("Waiting for {0}…", network === "localnet" ? t("localnet") : network) : t(WORD[step.status])}
            </span>
            <span className="min-w-0 flex-1 truncate">{t(step.labelKey, ...(step.labelValues ?? []))}</span>
            {step.error && <span className={cx("font-mono text-mono-small", step.programError ? "text-stamp-red" : "text-ink")}>{step.programError ? step.error : localizeText(language, t, step.error)}</span>}
            {step.signature && <TxLink sig={step.signature} />}
          </li>
        ))}
      </ol>
    </details>
  );
}
