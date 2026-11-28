"use client";

import { useEffect, useState } from "react";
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
}

export function Masthead({ clusterName, clusterAddress, network = "devnet", chainTime, untieKey, verifiedHref }: MastheadProps) {
  return (
    <header className="bg-paper">
      <div className="mx-auto grid max-w-page grid-cols-[1fr_auto_1fr] items-center gap-6 px-6 py-4">
        <Logo untieKey={untieKey} className="justify-self-start" />
        <p className="text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">
          {clusterName ?? "No cluster open"}
          {clusterName !== null && clusterAddress && (
            <>
              {" · "}
              <span className="font-mono normal-case tracking-normal" title={clusterAddress}>{shortKey(clusterAddress)}</span>
            </>
          )}
          {" · "}
          {network}
        </p>
        <div className="flex items-center gap-4 justify-self-end">
          <ChainClock unixSeconds={chainTime} />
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
      aria-label="Chain time, UTC"
      className="font-mono text-mono-small tabular-nums text-ink-muted"
      dateTime={now === null ? undefined : new Date(now * 1000).toISOString()}
    >
      {formatClock(now)}
    </time>
  );
}

/** The small "Verified on Solana" seal: a ring around a straight line (the untied knot). */
export function VerifiedSeal({ href }: { href?: string }) {
  const body = (
    <>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
        <circle cx="12" cy="12" r="11" strokeWidth="1" />
        <circle cx="12" cy="12" r="8.5" strokeWidth="1" />
        <path d="M6.5 12H17.5" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <span className="text-label font-semibold uppercase tracking-[0.08em]">Verified on Solana</span>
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
