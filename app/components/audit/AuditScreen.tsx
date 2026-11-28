"use client";

// DESIGN §7.11 and §8.3: "Audit this round". Public, no wallet. The selected RPC supplies chain
// data for the checks and the solver run in this browser (plan §6c).
// A row whose data could not be read is "unknown" (grey), never green.

import { isAddress, type Address } from "@solana/kit";
import { motion, useReducedMotion } from "motion/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button, LoadingLedger, Stamp } from "@/components/ui";
import { INK_WEAR_FILTER } from "@/components/ui/InkDefs";
import { useSandbox } from "@/components/sandbox/SandboxProvider";
import { auditRound, type AuditReport, type CheckRow, type Evidence } from "@/lib/audit/checks";
import { readAudit, roundAddressOf } from "@/lib/audit/read";
import { explorerAddressUrl, explorerTxUrl } from "@/lib/explorer";
import { formatDate, shortKey } from "@/lib/format";
import { auditRpc } from "@/lib/audit/rpc";
import { cx } from "@/lib/cx";

type Target = { round: Address } | { error: string } | null;

/** ?round=<address>, or ?cluster=<address>&n=<round number>. */
async function resolveTarget(params: URLSearchParams): Promise<Target> {
  const round = params.get("round")?.trim();
  const cluster = params.get("cluster")?.trim();
  const n = params.get("n")?.trim();
  if (round) return isAddress(round) ? { round } : { error: "That is not a valid round address." };
  if (cluster || n) {
    if (!cluster || !isAddress(cluster)) return { error: "That is not a valid cluster address." };
    if (!n || !/^[1-9][0-9]{0,18}$/.test(n)) return { error: "The round number must be a whole number from 1." };
    return { round: await roundAddressOf(cluster, BigInt(n)) };
  }
  return null;
}

type Load =
  | { state: "idle" }
  | { state: "loading"; round: Address }
  | { state: "error"; round: Address; message: string }
  | { state: "done"; round: Address; source: string; report: AuditReport; errors: string[] };

export function AuditScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // Subscribed so that Explorer links re-render once the server config (devnet or local validator) arrives.
  useSandbox();
  const selectedRpc = useRef("");
  const [rpcInput, setRpcInput] = useState("");
  const [target, setTarget] = useState<Target>(null);
  const [load, setLoad] = useState<Load>({ state: "idle" });
  const [attempt, setAttempt] = useState(0);

  const [roundText, setRoundText] = useState(params.get("round") ?? "");
  const [clusterText, setClusterText] = useState(params.get("cluster") ?? "");
  const [nText, setNText] = useState(params.get("n") ?? "");

  const query = params.toString();
  useEffect(() => {
    let live = true;
    void resolveTarget(new URLSearchParams(query)).then((t) => live && setTarget(t));
    return () => {
      live = false;
    };
  }, [query]);

  useEffect(() => {
    if (!target || !("round" in target)) {
      setLoad({ state: "idle" });
      return;
    }
    let live = true;
    const round = target.round;
    let selection;
    try {
      selection = auditRpc(window.location.origin, selectedRpc.current);
    } catch (e) {
      setLoad({ state: "error", round, message: e instanceof Error ? e.message : "The RPC URL is invalid." });
      return;
    }
    const { rpc, source, custom } = selection;
    setLoad({ state: "loading", round });
    void readAudit(rpc, round, custom).then((data) => {
      if (!live) return;
      if (custom && !data.round) {
        setLoad({ state: "error", round, message: "No round was found on this RPC. Check the round address and make sure the RPC is on the correct network." });
        return;
      }
      const errors = custom && data.errors.length ? ["Some data could not be read from your RPC. Check that the endpoint supports the required Solana reads."] : data.errors;
      setLoad({ state: "done", round, source, report: auditRound(custom ? { ...data, errors } : data), errors });
    }).catch(() => {
      if (live) setLoad({
        state: "error",
        round,
        message: custom
          ? "Your RPC could not read the round. Check the URL and key, and make sure the provider allows browser requests."
          : "The sandbox RPC could not read this round. Try again.",
      });
    });
    return () => {
      live = false;
    };
  }, [target, attempt]);

  const submit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      selectedRpc.current = rpcInput;
      const q = new URLSearchParams();
      if (roundText.trim()) q.set("round", roundText.trim());
      else {
        q.set("cluster", clusterText.trim());
        q.set("n", nText.trim());
      }
      if (q.toString() === query) setAttempt((a) => a + 1);
      else router.push(`${pathname}?${q.toString()}`);
    },
    [roundText, clusterText, nText, rpcInput, query, router, pathname],
  );

  const shownRound = load.state === "idle" ? null : load.round;

  return (
    <main className="mx-auto max-w-audit px-6 pt-10 pb-24">
      <h1 className="font-serif text-h1">Audit this round</h1>
      <p className="mt-2 font-mono text-mono-small text-ink-muted" data-testid="audit-round" data-round={shownRound ?? ""}>
        {shownRound ? (
          <a href={explorerAddressUrl(shownRound)} target="_blank" rel="noopener noreferrer" className="underline decoration-rule-strong underline-offset-2 hover:decoration-ink">
            {shownRound} <span aria-hidden="true">↗</span>
          </a>
        ) : (
          "—"
        )}
      </p>
      <p className="mt-4 text-body text-ink-muted">
        Every line below is recomputed in this browser from chain accounts and transaction logs, including a fresh run
        of the solver. No wallet is needed. A line that cannot be read stays grey; it is never marked as verified.
      </p>

      <form onSubmit={submit} className="mt-8 border-t border-ink pt-6" aria-label="Choose a round">
        <div className="grid gap-6 sm:grid-cols-[1fr_auto_1fr]">
          <label className="flex flex-col gap-2">
            <span className="text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">Round address</span>
            <input
              className="h-11 rounded-input border border-ink bg-paper px-3 font-mono text-mono-small"
              value={roundText}
              onChange={(e) => setRoundText(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              data-testid="audit-input-round"
            />
          </label>
          <span className="self-end pb-3 text-small text-ink-muted">or</span>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <label className="flex flex-col gap-2">
              <span className="text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">Cluster</span>
              <input
                className="h-11 rounded-input border border-ink bg-paper px-3 font-mono text-mono-small"
                value={clusterText}
                onChange={(e) => {
                  setClusterText(e.target.value);
                  if (e.target.value) setRoundText("");
                }}
                spellCheck={false}
                autoComplete="off"
                data-testid="audit-input-cluster"
              />
            </label>
            <label className="flex flex-col gap-2">
              <span className="text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">Round no.</span>
              <input
                inputMode="numeric"
                className="h-11 rounded-input border border-ink bg-paper px-3 text-right font-mono text-mono tabular-nums"
                value={nText}
                onChange={(e) => {
                  setNText(e.target.value);
                  if (e.target.value) setRoundText("");
                }}
                data-testid="audit-input-n"
              />
            </label>
          </div>
        </div>
        <label className="mt-6 flex max-w-md flex-col gap-2">
          <span className="text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">Use my own RPC (optional)</span>
          <input
            type="password"
            className="h-11 rounded-input border border-ink bg-paper px-3 font-mono text-mono-small"
            value={rpcInput}
            onChange={(e) => setRpcInput(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-describedby="audit-rpc-help"
          />
          <span id="audit-rpc-help" className="text-small text-ink-muted">Leave blank to use the sandbox RPC.</span>
        </label>
        <div className="mt-6 flex items-center gap-4">
          <Button type="submit" disabled={!roundText.trim() && !(clusterText.trim() && nText.trim())}>
            Audit this round
          </Button>
          {target && "error" in target && (
            <p role="status" className="text-small text-ink">
              {target.error}
            </p>
          )}
        </div>
      </form>

      {load.state === "error" && (
        <div role="alert" className="mt-8 bg-paper-sunk px-4 py-3 text-small text-ink">
          <p>{load.message}</p>
          <Button variant="secondary" className="mt-3" onClick={() => setAttempt((a) => a + 1)}>
            Read again
          </Button>
        </div>
      )}

      {load.state === "done" && (
        <p className="mt-8 break-all font-mono text-mono-small text-ink-muted">RPC source: {load.source}</p>
      )}

      {load.state === "done" && load.errors.length > 0 && (
        <div role="status" className="mt-8 bg-paper-sunk px-4 py-3" data-testid="audit-notice">
          <p className="text-small text-ink">
            Some round data could not be read. The affected lines stay grey.
          </p>
          <ul className="mt-1 text-small text-ink-muted">
            {load.errors.slice(0, 3).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          <Button variant="secondary" className="mt-3" onClick={() => setAttempt((a) => a + 1)}>
            Read again
          </Button>
        </div>
      )}

      <section className="mt-10" aria-label="Audit report">
        {load.state === "loading" && <LoadingLedger rows={9} />}
        {load.state === "done" && <Report report={load.report} />}
      </section>
    </main>
  );
}

function Report({ report }: { report: AuditReport }) {
  return (
    <>
      <ol className="border-b border-rule" data-testid="audit-rows" data-all-passed={report.allPassed}>
        {report.rows.map((row, i) => (
          <Row key={row.id} row={row} n={i + 1} />
        ))}
      </ol>
      {report.allPassed && report.roundId !== null && <AuditedSeal roundId={report.roundId} settledAt={report.settledAt} />}
    </>
  );
}

function Row({ row, n }: { row: CheckRow; n: number }) {
  return (
    <li
      className="grid grid-cols-[1fr_auto] items-start gap-x-6 border-t border-rule py-5"
      data-testid="audit-row"
      data-check={row.id}
      data-status={row.status}
    >
      <div className="min-w-0">
        <h2 className="flex gap-3 text-body font-semibold">
          <span className="w-6 shrink-0 font-serif text-h3 leading-6 tabular-nums">{n}.</span>
          <span>{row.title}</span>
        </h2>
        {row.reason && (
          <p className={cx("mt-2 pl-9 text-small", row.status === "equivalent" ? "text-green-ink" : "text-ink")}>{row.reason}</p>
        )}
        {row.evidence.length > 0 && (
          <ul className="mt-3 flex flex-col gap-1 pl-9">
            {row.evidence.map((e, j) => (
              <EvidenceLine key={j} e={e} />
            ))}
          </ul>
        )}
      </div>
      <Result row={row} />
    </li>
  );
}

function Result({ row }: { row: CheckRow }) {
  switch (row.status) {
    case "pass":
      return <Stamp kind="verified" size="sm" animated={false} className="shrink-0" />;
    case "equivalent":
      return (
        <span className="flex shrink-0 flex-col items-end gap-2">
          <span className="text-label font-semibold uppercase tracking-[0.08em] text-green-ink">Equivalent optimum</span>
          <Stamp kind="verified" size="sm" animated={false} />
        </span>
      );
    case "fail":
      return <Stamp kind="failed" size="sm" animated={false} className="shrink-0" />;
    default:
      return (
        <span className="shrink-0 font-mono text-mono-small text-ink-faint" aria-label="Unknown: could not be read">
          — unknown
        </span>
      );
  }
}

function EvidenceLine({ e }: { e: Evidence }) {
  const href = e.link ? (e.link.kind === "tx" ? explorerTxUrl(e.link.value) : explorerAddressUrl(e.link.value)) : null;
  return (
    <li className="flex flex-wrap items-baseline gap-x-3 font-mono text-mono-small text-ink-muted">
      {e.ok === false && <span className="text-label font-semibold uppercase tracking-[0.08em] text-stamp-red">Failed</span>}
      <span className={e.ok === false ? "text-ink" : undefined}>{e.text}</span>
      {href && e.link && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-ink underline decoration-rule-strong underline-offset-2 hover:decoration-ink"
          aria-label={`Open ${e.link.kind === "tx" ? "transaction" : "account"} ${shortKey(e.link.value)} in the Solana Explorer (new tab)`}
        >
          {shortKey(e.link.value)} <span aria-hidden="true">↗</span>
        </a>
      )}
    </li>
  );
}

/** DESIGN §7.11: when every check passes, a large, slightly tilted round seal `AUDITED · ROUND n · <date>`. */
function AuditedSeal({ roundId, settledAt }: { roundId: bigint; settledAt: number | null }) {
  const reduce = useReducedMotion();
  const date = formatDate(settledAt);
  return (
    <div className="mt-12 flex justify-end">
      <motion.span
        role="img"
        aria-label={`Audited: round ${roundId}, ${date}`}
        data-testid="audited-seal"
        className="inline-block text-green-ink select-none"
        style={{ filter: INK_WEAR_FILTER, rotate: -6 }}
        initial={reduce ? false : { scale: 1.4, opacity: 0 }}
        animate={reduce ? { scale: 1, opacity: 0.85 } : { scale: [1.4, 0.96, 1], opacity: [0, 0.9, 0.85] }}
        transition={{ duration: 0.18, times: [0, 0.66, 1], ease: "easeOut" }}
      >
        <span aria-hidden="true" className="flex size-44 items-center justify-center rounded-seal border-2 border-current p-1.5">
          <span className="flex size-full flex-col items-center justify-center gap-1 rounded-seal border border-current text-center font-mono font-semibold tracking-[0.12em]">
            <span className="text-small">AUDITED</span>
            <span className="text-label">ROUND {roundId.toString()}</span>
            <span className="text-label">{date.toUpperCase()}</span>
          </span>
        </span>
      </motion.span>
    </div>
  );
}
