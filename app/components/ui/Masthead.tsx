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
    <header>
      {/*
        C.2: the height never depends on what is in it. One row (72 px) from 1024 px; two rows (104 px) below, where the
        right group dissolves into the grid (`contents`) so the clock, toggle and seal sit beside the logo and the
        cluster line sits beside Start over. Every slot has a fixed width, so nothing wraps and nothing moves.
      */}
      <div className="mx-auto grid h-[104px] max-w-page grid-cols-[auto_minmax(0,1fr)_auto_auto] grid-rows-[52px_52px] items-center gap-x-3 px-4 md:px-6 lg:h-[72px] lg:grid-cols-[auto_minmax(0,1fr)_auto] lg:grid-rows-[72px] lg:gap-x-6">
        <Logo untieKey={untieKey} className="col-start-1 row-start-1 justify-self-start" />
        <p className="col-span-2 col-start-1 row-start-2 truncate text-label text-ink-muted lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:text-center">
          {clusterName ?? t("No cluster open")}
          {clusterName !== null && clusterAddress && (
            <>
              {" · "}
              <span className="font-mono" title={clusterAddress}>{shortKey(clusterAddress)}</span>
            </>
          )}
          {" · "}
          {network === "localnet" ? t("localnet") : network}
        </p>
        <div className="contents lg:col-start-3 lg:row-start-1 lg:flex lg:items-center lg:gap-4 lg:whitespace-nowrap">
          <span className="col-start-2 row-start-1 justify-self-end lg:w-[8ch] lg:text-right">
            {/* No cluster, no chain time to show: the slot stays reserved and empty instead of printing a stray dash. */}
            {clusterName !== null && <ChainClock unixSeconds={chainTime} />}
          </span>
          <span className="col-start-3 row-start-1 lg:w-[4.5rem]">
            <LanguageToggle />
          </span>
          <span className="col-span-2 col-start-3 row-start-2 h-11 w-[7.5rem] justify-self-end lg:col-span-1">{demoAction}</span>
          <span className="col-start-4 row-start-1 lg:flex lg:justify-end">
            <VerifiedSeal href={verifiedHref} />
          </span>
        </div>
      </div>
      {/* The double rule: 1 px ink, a 2 px gap, 1 px ink at 25 %. */}
      <div className="h-px bg-ink" />
      <div className="mt-0.5 h-px bg-ink/25" />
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
      className="block whitespace-nowrap font-mono text-mono-small tabular-nums text-ink-muted"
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
      <span className="text-label font-semibold max-[1279px]:sr-only">{t("Verified on Solana")}</span>
    </>
  );
  const cls = "inline-flex items-center gap-2 whitespace-nowrap text-green-ink";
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
          {index > 0 && <span aria-hidden="true" className="text-small text-ink-muted">|</span>}
          <button
            type="button"
            lang={option}
            aria-pressed={option === language}
            onClick={() => choose(option)}
            className={`px-1 py-1 text-label font-semibold ${option === language ? "text-ink" : "text-ink-muted"}`}
          >
            {option.toUpperCase()}
          </button>
        </span>
      ))}
    </div>
  );
}
