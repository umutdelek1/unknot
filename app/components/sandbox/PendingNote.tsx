"use client";

import { useT } from "@/components/LanguageProvider";

import { useEffect, useState } from "react";
import { CONFIRM_TIMEOUT_MS } from "@/lib/sandbox/tx";
import { useSandbox } from "./SandboxProvider";

/** Seconds since `active` last became true; 0 while idle. Ticks once a second, so it costs nothing while idle. */
function useElapsed(active: boolean): number {
  const [s, setS] = useState(0);
  useEffect(() => {
    if (!active) {
      setS(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => setS(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return s;
}

/**
 * DESIGN §7.12: while a transaction is on its way, say what is being waited for and for how long. Ink on paper, no
 * spinner. After a while the note admits that the chain is slow, and says when the screen will give up.
 */
export function PendingNote({ active, what = "" }: { active: boolean; what?: string }) {
  const t = useT();
  const sb = useSandbox();
  const elapsed = useElapsed(active);
  if (!active) return null;
  const network = sb.config?.network ?? "devnet";
  const limit = CONFIRM_TIMEOUT_MS / 1000;
  return (
    <p role="status" aria-live="polite" className="text-small text-ink-muted" data-testid="pending-note" data-elapsed={elapsed}>
      {what && <>{what} </>}
      {t("Waiting for {0} confirmation…", network === "localnet" ? t("localnet") : network)}{" "}<span className="font-mono tabular-nums">{t("{0} s", elapsed)}</span>
      {elapsed >= 12 && (
        <> · {t("{0} is slow right now. The screen waits up to {1} per transaction.", network === "devnet" ? t("Devnet") : t("The chain"), t("{0} s", limit))}</>
      )}
    </p>
  );
}
