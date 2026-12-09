"use client";

import { useLanguage, useT } from "@/components/LanguageProvider";

// DESIGN §7.10. "Fraud desk": a file card at the right of the round screen with four attempts to break the round.
// Each button builds a real transaction and the program refuses it. Red appears only for that refusal: the REJECTED
// stamp and the error name. The buttons stay shut until funding has closed (plan 1.4: the time checks come first, so an
// earlier attempt would be refused with DeadlineNotReached instead of the error it is meant to show).

import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Button, Reveal, Sheet, Stamp, TxLink } from "@/components/ui";
import { cx } from "@/lib/cx";
import { formatCountdown, formatUnits } from "@/lib/format";
import { ATTACKS, attackAvailable, RUN, roundFigures, type AttackId, type AttackInfo, type AttackOutcome } from "@/lib/sandbox/attacks";
import { readChain } from "@/lib/sandbox/chain";
import { roundPhase, secondsLeft } from "@/lib/sandbox/derive";
import { toUiError, type UiError } from "@/lib/sandbox/tx";
import { Notice } from "./Notice";
import { PendingNote } from "./PendingNote";
import { useSandbox } from "./SandboxProvider";
import { track } from "@/lib/analytics";

interface Result {
  outcome: AttackOutcome | null;
  error: UiError | null;
  /** What chain says about the round after the attempt; `same` is false when anything differs. */
  figures: { budgets: bigint; closed: bigint; same: boolean } | null;
}

/** DESIGN §9: the row's red-wash fades 600 ms after the stamp. */
const FLASH_MS = 600;

export function FraudDesk({ locked, onWorking }: { locked: boolean; onWorking: (working: boolean) => void }) {
  const t = useT();
  const reduce = useReducedMotion();
  const sb = useSandbox();
  const [results, setResults] = useState<Partial<Record<AttackId, Result>>>({});
  // Finished attempts per row, so a repeated attempt (claim after the settlement) is told apart from the earlier one.
  const [runs, setRuns] = useState<Partial<Record<AttackId, number>>>({});
  const [running, setRunning] = useState<AttackId | null>(null);
  const [record, setRecord] = useState(true);
  const [flash, setFlash] = useState<AttackId | null>(null);
  // What chain said about the round after the latest refused attempt.
  const [lastFigures, setLastFigures] = useState<NonNullable<Result["figures"]> | null>(null);
  const inFlight = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const round = sb.view?.round?.data ?? null;
  const phase = round ? roundPhase(round, sb.now) : null;
  const opensIn = round ? secondsLeft(round.fundingDeadline, sb.now) : null;
  const settleLeft = round ? secondsLeft(round.settleDeadline, sb.now) : null;
  const open = phase === "closed-funding" && settleLeft !== 0;
  // The victim of "claim" is company L (attacks.ts): it still has a payout to steal until it has claimed.
  const victimOps = sb.signers?.L.ops.address ?? null;
  const victim = victimOps ? sb.view?.members.find((m) => m.data.opsKey === victimOps) : undefined;
  const victimUnclaimed = !!victim && !!sb.view?.memberRounds.some((mr) => mr.data.member === victim.address && !mr.data.claimed);
  const window_ = { phase, settleWindowOpen: settleLeft !== 0, victimUnclaimed };
  const canRun = !!sb.tx && !!sb.signers && !!sb.token && !!sb.rpc;
  const available = (id: AttackId) => canRun && attackAvailable(id, window_);
  const ready = ATTACKS.some((a) => available(a.id));
  const afterSettle = phase === "settled" && available("claim");
  const refused = ATTACKS.filter((a) => results[a.id]?.outcome).length;

  async function attempt(info: AttackInfo) {
    if (inFlight.current || !available(info.id) || !sb.tx || !sb.signers || !sb.token || !sb.rpc || !sb.cluster) return;
    const finish = sb.beginAction();
    if (!finish) return;
    inFlight.current = true;
    setRunning(info.id);
    onWorking(true);
    let result: Result;
    try {
      // A fresh read before and after, so "nothing changed" compares two readings of the chain, not a stale poll.
      const before = await readChain(sb.rpc, sb.cluster, sb.view);
      const known = new Set(before.invoices.map((i) => i.address as string));
      const figuresBefore = roundFigures(before, known);
      const outcome = await RUN[info.id]({ tx: sb.tx, token: sb.token, view: before, signers: sb.signers, record });
      const after = await readChain(sb.rpc, sb.cluster, before);
      const figuresAfter = roundFigures(after, known);
      result = {
        outcome,
        error: null,
        figures: figuresAfter
          ? { budgets: figuresAfter.budgets, closed: figuresAfter.closed, same: figuresBefore?.digest === figuresAfter.digest }
          : null,
      };
    } catch (e) {
      result = { outcome: null, error: toUiError(e), figures: null };
    } finally {
      finish();
      inFlight.current = false;
      setRunning(null);
      onWorking(false);
    }
    track("fraud_attempted", { attack: info.id, refused: result.outcome !== null });
    setResults((r) => ({ ...r, [info.id]: result }));
    setRuns((n) => ({ ...n, [info.id]: (n[info.id] ?? 0) + 1 }));
    if (result.outcome) {
      if (result.figures) setLastFigures(result.figures);
      if (!reduce) {
        setFlash(info.id);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setFlash(null), FLASH_MS);
      }
    }
    void sb.refresh();
  }

  return (
    <Sheet aria-labelledby="fraud-h" data-testid="fraud-desk" stack={1} pad="sm" className="xl:sticky xl:top-6">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="fraud-h" className="text-h3 font-semibold">{t("Fraud desk")}</h3>
        <p className="text-label text-ink-muted" data-testid="attempt-count" data-count={refused}>
          {refused} {t(refused === 1 ? "attempt" : "attempts")}
        </p>
      </div>
      <p className="mt-1 text-small text-ink-muted">{t("Try to break the round. The program will refuse.")}</p>

      {/* Reserved: the longest sentence ("Round figures differ …") takes three lines, so the rows never move when it changes. */}
      <p className="mt-3 min-h-[3.75rem] text-small" data-testid="fraud-status" data-ready={ready}>
        {phase === "funding" && (
          <span className="text-amber-ink">
            {t("Opens when funding closes, in")}{" "} <span className="font-mono tabular-nums" data-testid="fraud-countdown">{opensIn === null ? "—" : formatCountdown(opensIn)}</span>.
          </span>
        )}
        {phase === "closed-funding" && open && !sb.token && <span className="text-ink-muted">{t("This browser holds no token for this cluster, so it cannot run the attempts.")}</span>}
        {phase === "closed-funding" && open && sb.token && !lastFigures && <span className="text-ink-muted">{t("Funding is closed. The round waits for a settlement.")}</span>}
        {phase === "closed-funding" && open && sb.token && lastFigures && (
          <span className="text-ink-muted" data-testid="fraud-figures" data-same={lastFigures.same}>
            {lastFigures.same ? t("Round figures unchanged") : <span className="text-amber-ink">{t("Round figures differ from before. Read the ledger")}</span>}{t(": budgets")}{" "}
            <span className="amount">{formatUnits(lastFigures.budgets)}</span>{t(", closed")}{" "}
            <span className="amount">{formatUnits(lastFigures.closed)}</span>.
          </span>
        )}
        {phase === "closed-funding" && !open && <span className="text-ink-muted">{t("The settle window has passed.")}</span>}
        {afterSettle && <span className="text-ink-muted">{t("The round is settled. Payouts wait to be claimed: try to take one.")}</span>}
        {(phase === "settled" || phase === "aborted") && !afterSettle && <span className="text-ink-muted">{t("This round is closed. Open the next one to try again.")}</span>}
        {phase === null && <span className="text-ink-muted">{t("Reading the chain clock…")}</span>}
      </p>

      <ol className="mt-3 flex flex-col">
        {ATTACKS.map((info) => {
          const r = results[info.id];
          return (
            <li
              key={info.id}
              data-testid={`attack-${info.id}`}
              data-error={r?.outcome?.error ?? ""}
              data-runs={runs[info.id] ?? 0}
              className={cx("border-t border-rule px-1 py-2.5", !reduce && flash === info.id && "bg-red-wash")}
            >
              <div className="grid grid-cols-[minmax(7.5rem,1fr)_auto] items-center gap-x-3">
                <p className="text-small font-medium">{t(info.title)}</p>
                <Button
                  variant="danger"
                  size="sm" className="h-auto! min-h-8 max-w-[10.5rem] py-1 leading-4 whitespace-normal!"
                  data-testid={`attack-${info.id}-button`}
                  onClick={() => void attempt(info)}
                  loading={running === info.id ? "confirming" : null}
                  disabled={!available(info.id) || locked || running !== null}
                >
                  {t(info.action)}
                </Button>
              </div>
              {running === info.id && <div className="mt-2"><PendingNote active /></div>}
              {/* The result opens by growing its row (180 ms), once per attempt, not in one frame. */}
              {r?.error && <Reveal key={`e${runs[info.id] ?? 0}`}><div className="pt-3"><Notice error={r.error} onRetry={() => void attempt(info)} /></div></Reveal>}
              {r?.outcome && <Reveal key={`o${runs[info.id] ?? 0}`}><Rejection info={info} outcome={r.outcome} figures={r.figures} /></Reveal>}
            </li>
          );
        })}
      </ol>

      <label className="flex items-start gap-2 border-t border-rule pt-3 text-small text-ink-muted">
        <input type="checkbox" className="mt-1 accent-ink" checked={record} onChange={(e) => setRecord(e.target.checked)} disabled={running !== null} data-testid="fraud-record" />
        <span>{t("Record refused transactions on-chain.")}</span>
      </label>
    </Sheet>
  );
}

function Rejection({ info, outcome, figures }: { info: AttackInfo; outcome: AttackOutcome; figures: Result["figures"] }) {
  const { language, t } = useLanguage();
  const knownInvoice = outcome.note?.match(/^(.+) again, same seller\.$/)?.[1];
  return (
    <div className="flex flex-col gap-1 pt-2" role="status">
      <div className="flex items-center gap-3">
        <Stamp kind="rejected" size="sm" />
        <span className="font-mono text-mono-small text-stamp-red" data-testid="attack-error">{outcome.error}</span>
      </div>
      <p className="text-small">{t(info.explanation[outcome.error] ?? "The program refused this transaction.")}</p>
      {outcome.note && <p className="text-small text-ink-muted">{language === "en" ? outcome.note : knownInvoice ? t("{0} again, same seller.", knownInvoice) : t("An invoice that is already registered, again.")}</p>}
      <p className="text-small text-ink-muted" data-testid="attack-proof" data-recorded={outcome.signature !== null}>
        {outcome.signature ? <>{t("Recorded")}{" "}<TxLink sig={outcome.signature} /></> : t("Simulated")}
        {" · "}
        <span data-testid="attack-unchanged" data-same={figures?.same ?? ""}>
          {figures?.same === false ? <span className="text-amber-ink">{t("Round figures differ.")}</span> : t("No balances changed.")}
        </span>
      </p>
    </div>
  );
}
