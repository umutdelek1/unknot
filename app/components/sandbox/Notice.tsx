"use client";

import { useLanguage } from "@/components/LanguageProvider";

import { localizeText } from "@/lib/i18n";
import { Button, Stamp } from "@/components/ui";
import type { UiError } from "@/lib/sandbox/tx";

// Program rejections get the REJECTED stamp and the SPEC error name (DESIGN §7.10, §10); anything else is a plain
// strip on `paper-sunk`: red is reserved for the chain refusing something. A timeout, a busy server or a dropped
// connection says what happened, that nothing was lost, and offers "Try again" (secondary: the one green button is
// elsewhere on the screen).

export function Notice({ error, onRetry }: { error: UiError | null; onRetry?: () => void }) {
  const { language, t } = useLanguage();
  if (!error) return null;
  if (error.program) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-card border border-stamp-red/40 bg-red-wash px-4 py-3 shadow-slip">
        <Stamp kind="rejected" detail={error.text} />
        <p className="text-small">
          {t("Rejected by the program:")}{" "} <span className="font-mono text-stamp-red">{error.text}</span>{t(". No balances changed.")}
        </p>
      </div>
    );
  }
  // Explained failures (kind set, not "other") are sentences; a raw message stays in mono.
  const copy = language === "tr" && error.localized
    ? t(error.localized.key, ...error.localized.values)
    : localizeText(language, t, error.text, error.kind === "timeout" ? "Transaction confirmation timed out. Check the ledger before trying again." : undefined);
  const prose = error.kind !== undefined && error.kind !== "other";
  return (
    <div role="alert" data-testid="notice" data-kind={error.kind ?? "other"} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-card border border-rule-strong bg-paper-raised px-4 py-3 shadow-slip">
      <p className={prose ? "min-w-0 flex-1 text-small text-ink" : "min-w-0 flex-1 font-mono text-mono-small text-ink"}>{copy}</p>
      {error.retryable && onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry} data-testid="notice-retry">
          {t("Try again")}
        </Button>
      )}
    </div>
  );
}
