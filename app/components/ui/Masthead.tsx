"use client";

import { useLanguage, useT } from "@/components/LanguageProvider";
import { LANGUAGES } from "@/lib/i18n";

import { useEffect, useState, type ReactNode } from "react";
import { EM_DASH, formatClock, shortKey } from "@/lib/format";
import { Logo } from "./Logo";

// DESIGN §7.1. A newspaper title strip: logo left, cluster line centred, chain clock and seal right.
// Beneath: a 1 px ink rule, and 2 px under it a 1 px `rule` (the double rule).

export interface MastheadProps {
  /** A readable name for the cluster ("Demo cluster"); `null` prints "No cluster open". */
  clusterName: string | null;
  /** The cluster's address as read from chain; printed shortened (`7xKX…9fQa`), in mono, after the name. */
  clusterAddress?: string | null;
  network?: string;
  /** Unix seconds of the latest chain time read; the clock ticks per second from it. `null` prints "—". */
  chainTime: number | null;
  /** Increment on every successful settlement to replay the logo's knot opening. */
  untieKey?: number;
  /** Explorer link for the "Verified on Solana" seal (e.g. the program or round address). */
  verifiedHref?: string;
  demoAction?: ReactNode;
}

export function Masthead({ clusterName, clusterAddress, network = "devnet", chainTime, untieKey, verifiedHref, demoAction }: MastheadProps) {
  const t = useT();
  return (
    <header className="bg-paper">
      <div className="mx-auto grid max-w-page grid-cols-[1fr_auto] items-center gap-x-5 gap-y-2 md:grid-cols-[1fr_auto_1fr] px-6 py-4">
        <Logo untieKey={untieKey} className="col-start-1 row-start-1 justify-self-start" />
        <p className="col-span-2 row-start-2 text-label font-semibold uppercase tracking-[0.08em] text-ink-muted md:col-span-1 md:col-start-2 md:row-start-1">
          {clusterName ?? t("No cluster open")}
          {clusterName !== null && clusterAddress && (
            <>
              {" · "}
              <span className="font-mono normal-case tracking-normal" title={clusterAddress}>{shortKey(clusterAddress)}</span>
            </>
          )}
          {" · "}
          {network === "localnet" ? t("localnet") : network}
        </p>
        <div className="col-start-2 row-start-1 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 justify-self-end md:col-start-3">
          <ChainClock unixSeconds={chainTime} />
          <LanguageToggle />
          {demoAction}
          <VerifiedSeal href={verifiedHref} />
        </div>
      </div>
      <div className="h-px bg-ink" />
      <div className="mt-0.5 h-px bg-rule" />
    </header>
  );
}

/** Chain clock, second by second. Renders "—" until a chain time is known and until mounted. */
export function ChainClock({ unixSeconds }: { unixSeconds: number | null }) {
  const t = useT();
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    if (unixSeconds === null) {
      setNow(null);
      return;
    }
    const startedAt = performance.now();
    const read = () => unixSeconds + Math.floor((performance.now() - startedAt) / 1000);
    setNow(read());
    const id = window.setInterval(() => setNow(read()), 1000);
    return () => window.clearInterval(id);
  }, [unixSeconds]);

  return (
    <time
      aria-label={t("Chain time, UTC")}
      className="font-mono text-mono-small tabular-nums text-ink-muted"
      dateTime={now === null ? undefined : new Date(now * 1000).toISOString()}
    >
      {formatClock(now)}
    </time>
  );
}

/** The small "Verified on Solana" seal: a ring around a straight line (the untied knot). */
export function VerifiedSeal({ href }: { href?: string }) {
  const t = useT();
  const body = (
    <>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
        <circle cx="12" cy="12" r="11" strokeWidth="1" />
        <circle cx="12" cy="12" r="8.5" strokeWidth="1" />
        <path d="M6.5 12H17.5" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <span className="text-label font-semibold uppercase tracking-[0.08em]">{t("Verified on Solana")}</span>
    </>
  );
  const cls = "inline-flex items-center gap-2 text-green-ink";
  return href ? (
    <a className={cls} href={href} target="_blank" rel="noopener noreferrer">
      {body}
    </a>
  ) : (
    <span className={cls}>{body}</span>
  );
}

function LanguageToggle() {
  const { language, choose, t } = useLanguage();
  return (
    <div role="group" aria-label={t("Language")} className="flex items-center gap-1 whitespace-nowrap">
      {LANGUAGES.map((option, index) => (
        <span key={option} className="inline-flex items-center gap-1">
          {index > 0 && <span aria-hidden="true" className="text-small text-ink-faint">|</span>}
          <button
            type="button"
            lang={option}
            aria-pressed={option === language}
            onClick={() => choose(option)}
            className={`px-1 py-1 text-label font-semibold tracking-[0.08em] ${option === language ? "text-ink" : "text-ink-faint"}`}
          >
            {option.toUpperCase()}
          </button>
        </span>
      ))}
    </div>
  );
}
