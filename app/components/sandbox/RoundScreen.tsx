"use client";

import { useT } from "@/components/LanguageProvider";
import { motion, useReducedMotion } from "motion/react";
import { STAMP_PRESS_SECONDS, STAMP_STAGGER_SECONDS } from "@/components/ui/Stamp";

// DESIGN §8.2. Round: rail on the left; in the main column the round's state, the big figure, the solver preview, the
// budgets and the single green action of the moment: Settle in one transaction, then the claims.
// open_round → deposit_budget for every member (0 included, automatic) → Solve (browser) → Settle (server, solver key) → Claim.

import {
  decomposeCycles,
  InvoiceStatus,
  RoundState,
  type Keyed,
  type Member,
  type MemberRound,
  type SettlementPlan,
} from "@unknot/client";
import type { Address } from "@solana/kit";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, EmptyState, Figure, LoadingLedger, RoundRail, Sheet, Stamp, TxLink, type RoundRailStep } from "@/components/ui";
import { EM_DASH, formatCountdown, formatUnits, shortKey } from "@/lib/format";
import {
  cashUsed,
  claimAmount,
  clusterDebt,
  hex,
  memberName,
  railCurrent,
  roundPhase,
  secondsLeft,
  sortMembers,
} from "@/lib/sandbox/derive";
import { findTx } from "@/lib/sandbox/meta";
import { liquidityBase } from "@/lib/sandbox/liquidity";
import { abortExpiredRound, claimFor, depositBudgets, fetchSettlement, membersToFund, previewDigest, previewOf, settle, snapshotFromView, solvePreview, type Settlement } from "@/lib/sandbox/round";
import { toUiError, type UiError } from "@/lib/sandbox/tx";
import { SANDBOX_ROLES } from "@unknot/client";
import { FraudDesk } from "./FraudDesk";
import { LiquiditySlider } from "./LiquiditySlider";
import { Notice } from "./Notice";
import { Page } from "./Page";
import { PendingNote } from "./PendingNote";
import { RopeGraph, type RopeInvoice } from "./RopeGraph";
import { SettlementNotices } from "./SettlementNotices";
import { useSandbox } from "./SandboxProvider";
import { roundNumber, track } from "@/lib/analytics";

type Busy = null | "fund" | "solve" | "settle" | "claim" | "abort";

export function RoundScreen() {
  const t = useT();
  const reduce = useReducedMotion();
  const sb = useSandbox();
  const router = useRouter();
  const view = sb.view;
  const round = view?.round ?? null;
  const [preview, setPreview] = useState<{ round: Address; plan: SettlementPlan; digest: string } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [retry, setRetry] = useState(0);
  const funded = useRef<string | null>(null);
  const settledHere = useRef<Address | null>(null);
  // What "Try again" repeats after a timeout or a dropped connection.
  const lastRun = useRef<(() => void) | null>(null);
  // The closing: the settlement of this round (RoundSettled event, its transaction and chain time), and whether the rope
  // graph is still playing it. The big figure counts up and the logo's knot opens only when the graph has finished.
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [animating, setAnimating] = useState(false);
  // Synchronous guard: a second click before React re-renders the disabled button sends nothing.
  const inFlight = useRef(false);
  // The Fraud desk is running an attempt: the round's own buttons wait.
  const [attacking, setAttacking] = useState(false);

  const phase = round ? roundPhase(round.data, sb.now) : null;

  // Funding is automatic: every member without a MemberRound deposits what its ops account holds (0 in round 1), once per round.
  useEffect(() => {
    if (!view || !round || phase !== "funding" || !sb.signers || !sb.tx) return;
    if (membersToFund(view).length === 0 || funded.current === `${round.address}:${retry}`) return;
    const finish = sb.beginAction();
    if (!finish) return;
    funded.current = `${round.address}:${retry}`;
    setBusy("fund");
    setError(null);
    depositBudgets(sb.tx, view, sb.signers)
      .then(() => sb.refresh())
      .catch((e: unknown) => setError(toUiError(e)))
      .finally(() => {
        finish();
        setBusy(null);
      });
  }, [view, round, phase, sb, retry]);

  // A preview is a picture of the chain at the moment it was made. If a budget or an invoice changes before the round
  // settles, it is made again from the new reading (no RPC call: the poll has just read all of it).
  useEffect(() => {
    if (!preview || !view || !round || round.data.state === RoundState.Settled) return;
    if (preview.round !== round.address) return;
    const snapshot = snapshotFromView(view);
    if (!snapshot || previewDigest(snapshot) === preview.digest) return;
    try {
      setPreview({ round: round.address, ...previewOf(snapshot) });
    } catch {
      setPreview(null); // the new input cannot be solved: no figure is better than a stale one
    }
  }, [view, round, preview]);

  // RoundSettled of the settled round, read from the settle transaction's logs (a reload scans the round's signatures).
  const settledAddress = round && round.data.state === RoundState.Settled ? round.address : null;
  const settleSig = settledAddress ? (findTx(sb.meta, "settle", settledAddress)?.signature ?? null) : null;
  useEffect(() => {
    if (!settledAddress || !sb.rpc || settlement?.event.round === settledAddress) return;
    const rpc = sb.rpc;
    let live = true;
    let timer: number | undefined;
    let resume: (() => void) | undefined;
    (async () => {
      for (let attempt = 0; attempt < 4 && live; attempt++) {
        const found = await fetchSettlement(rpc, settledAddress, settleSig).catch(() => null);
        if (found) return live && setSettlement(found);
        if (!live) return;
        if (attempt < 3) await new Promise<void>((resolve) => {
          resume = resolve;
          timer = window.setTimeout(resolve, 1500);
        });
      }
      if (live) {
        // Unreadable: show the settled state as it is on chain, without the animation.
        setAnimating(false);
        sb.setClosing(false);
      }
    })();
    return () => {
      live = false;
      window.clearTimeout(timer);
      resume?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledAddress, sb.rpc, settleSig, settlement?.event.round]);

  if (!sb.ready) return <Page><RoundSkeleton /></Page>;
  if (!sb.cluster || sb.missing) {
    return (
      <Page>
        <EmptyState action={<Button variant="secondary" onClick={() => router.push("/")}>{t("Go to the cluster")}</Button>}>
          {t("No cluster is open in this browser.")}
        </EmptyState>
      </Page>
    );
  }
  if (!view) return <Page><RoundSkeleton /></Page>;
  if (!round) {
    return (
      <Page>
        <EmptyState action={<Button variant="secondary" onClick={() => router.push("/")}>{t("Go to the cluster")}</Button>}>
          {t("No round has been opened yet. Open one from the cluster screen.")}
        </EmptyState>
      </Page>
    );
  }

  const r = round.data;
  const settled = r.state === RoundState.Settled;
  const aborted = r.state === RoundState.Aborted;
  const members = sortMembers(view.members, sb.signers ? SANDBOX_ROLES.map((k) => sb.signers![k].ops.address as string) : []);
  const mrOf = new Map(view.memberRounds.map((mr) => [mr.data.member, mr]));
  const thisPreview = preview && preview.round === round.address && !settled ? preview.plan : null;
  const previewDigestShort = preview && thisPreview ? preview.digest.length.toString(36) + ":" + hashShort(preview.digest) : "";
  const previewed = thisPreview !== null;
  const unclaimed = members.filter((m) => {
    const mr = mrOf.get(m.address);
    return mr && !mr.data.claimed;
  });

  const closed = settled ? r.totalX : thisPreview ? thisPreview.result.closed : null;
  const thisSettlement = settlement && settlement.event.round === round.address ? settlement : null;
  const thisEvent = thisSettlement?.event ?? null;
  // The graph plays the closing once the event is known, only for a settlement this page watched happen.
  const playKey = settled && animating && thisEvent ? round.address : null;
  const holdFigure = settled && animating && !reduce;
  const figure = holdFigure ? 0n : closed;

  const prev = new Map((thisEvent?.invoices ?? []).map((i) => [i.invoice as string, i]));
  const ropeInvoices: RopeInvoice[] = view.invoices
    .filter((i) => i.data.status === InvoiceStatus.Accepted)
    .map((i) => {
      const e = prev.get(i.address);
      return {
        id: i.address,
        debtor: i.data.debtor,
        seller: i.data.seller,
        before: e ? e.prevOutstanding : i.data.outstanding,
        after: e ? e.prevOutstanding - e.x : i.data.outstanding,
      };
    });
  const partiesOf = new Map(view.invoices.map((i) => [i.address as string, i.data]));
  const cycles = thisEvent
    ? decomposeCycles(
        thisEvent.invoices.flatMap((e) => {
          const inv = partiesOf.get(e.invoice);
          return inv ? [{ invoice: e.invoice, debtor: inv.debtor, seller: inv.seller, x: e.x }] : [];
        }),
      )
    : null;
  const ropeNodes = members.map((m) => ({ id: m.address as string, name: memberName(m.data) }));
  const debt = clusterDebt(view.invoices);
  const sliderBase = liquidityBase({ members: view.members, invoices: view.invoices, round, cluster: view.cluster, settled: thisEvent });
  const cash = settled ? cashUsed(view.memberRounds) : thisPreview ? thisPreview.result.cashUsed : null;
  const fundingLeft = secondsLeft(r.fundingDeadline, sb.now);
  const settleLeft = secondsLeft(r.settleDeadline, sb.now);
  const expired = phase === "closed-funding" && settleLeft === 0;
  // Every member's budget is in: the solver's input is final (the cutoff is fixed, a MemberRound is written once), so the
  // preview can be run while the funding window is still open. Settling still waits for the window to close.
  const budgetsIn = members.length > 0 && membersToFund(view).length === 0;
  const canSolve = (phase === "closed-funding" && !expired) || (phase === "funding" && budgetsIn);

  const tx = (kind: Parameters<typeof findTx>[1], ref?: string) => findTx(sb.meta, kind, ref);
  const settleNote = tx("settle", round.address);
  const claimNote = tx("claim");
  const steps: RoundRailStep[] = [
    { time: Number(r.cutoffTs), txSig: tx("open", round.address)?.signature ?? null },
    { time: Number(r.fundingDeadline), txSig: tx("deposit")?.signature ?? null },
    { time: null, txSig: null },
    { time: settleNote?.time ?? null, txSig: settleNote?.signature ?? null },
    { time: claimNote?.time ?? null, txSig: claimNote?.signature ?? null },
  ];

  const idle = busy === null && !attacking;

  async function run(kind: Exclude<Busy, null>, fn: () => Promise<void>) {
    if (inFlight.current) return;
    const finish = sb.beginAction();
    if (!finish) return;
    lastRun.current = () => void run(kind, fn);
    inFlight.current = true;
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (e) {
      track("action_failed", { action: kind });
      setError(toUiError(e));
      // After a timeout the transaction may still have landed: read the chain so the screen shows what is true.
      void sb.refresh();
    } finally {
      finish();
      inFlight.current = false;
      setBusy(null);
    }
  }

  const solve = () =>
    run("solve", async () => {
      if (!sb.rpc) return;
      setPreview({ round: round.address, ...(await solvePreview(sb.rpc, round.address, view, Object.keys(sb.meta?.invoices ?? {}) as Address[])) });
      track("netting_solved", { round_number: roundNumber(round.data.id) });
    });

  const settleNow = () =>
    run("settle", async () => {
      setAnimating(true);
      sb.setClosing(true);
      try {
        await settle(view.clusterAddress, round.address, sb.now);
        settledHere.current = round.address;
        track("round_settled", { round_number: roundNumber(round.data.id) });
        await sb.refresh();
      } catch (e) {
        setAnimating(false);
        sb.setClosing(false);
        throw e;
      }
    });

  const claimOne = (m: Keyed<Member>) =>
    run("claim", async () => {
      if (!sb.tx) return;
      await claimFor(sb.tx, view, m);
      track("payout_claimed", { round_number: roundNumber(round.data.id), scope: "one" });
      await sb.refresh();
    });

  const claimAll = () =>
    run("claim", async () => {
      const tx = sb.tx;
      if (!tx) return;
      const results = await Promise.allSettled(unclaimed.map((m) => claimFor(tx, view, m)));
      await sb.refresh();
      const failed = results.find((x): x is PromiseRejectedResult => x.status === "rejected");
      if (failed) throw failed.reason;
      track("payout_claimed", { round_number: roundNumber(round.data.id), scope: "all" });
    });

  const abort = () =>
    run("abort", async () => {
      if (!sb.tx || !sb.signers) return;
      await abortExpiredRound(sb.tx, view, round, sb.signers);
      track("round_aborted", { round_number: roundNumber(round.data.id) });
      await sb.refresh();
    });

  // The one green button of this moment.
  const primary = (() => {
    // Settling before the window closes would be refused (DeadlineNotReached): the button waits, with the time left.
    if (phase === "funding" && budgetsIn)
      return (
        // The countdown hangs under the button without adding height, so the header never changes size.
        <div className="relative">
          <Button disabled>{t("Settle in one transaction")}</Button>
          <p className="absolute top-full right-0 mt-1 whitespace-nowrap text-small text-amber-ink" data-testid="settle-countdown" data-left={fundingLeft ?? ""}>
            {t("Opens in")}{" "} <span className="font-mono tabular-nums">{fundingLeft === null ? EM_DASH : formatCountdown(fundingLeft)}</span>
          </p>
        </div>
      );
    if (phase === "closed-funding" && !expired)
      return <Button onClick={settleNow} loading={busy === "settle" ? "confirming" : null} disabled={!previewed || !idle}>{t("Settle in one transaction")}</Button>;
    if ((settled || aborted) && unclaimed.length > 0)
      return <Button onClick={claimAll} loading={busy === "claim" ? "confirming" : null} disabled={!idle}>{t("Claim for all members")}</Button>;
    return null;
  })();

  return (
    <Page>
      {/* DESIGN §8.2: rail | main | Fraud desk. The wide tables go under main and desk together, so nothing wraps. */}
      <div className="grid grid-cols-1 gap-x-8 gap-y-8 lg:grid-cols-[11rem_minmax(0,1fr)] xl:grid-cols-[11rem_minmax(0,1fr)_22rem]">
        <aside className="min-w-0 lg:row-span-2">
          <RoundRail current={railCurrent(r, sb.now, previewed, view.memberRounds, members.length)} steps={steps} />
        </aside>

        <div className="flex min-w-0 flex-col gap-8 lg:col-start-2">
          <header className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-[minmax(0,1fr)_auto]">
            <div>
              <h1 className="font-serif text-h1">
                {t("Round")}{" "} <span className="font-mono tabular-nums text-h2" data-testid="round-id" data-round={round.address}>{r.id.toString()}</span>
              </h1>
              <p className="mt-1 min-h-[3.75rem] text-small" data-testid="round-status">
                {phase === "funding" && (
                  <span className="text-amber-ink">
                    {t("Funding closes in")}{" "} <span className="font-mono tabular-nums">{fundingLeft === null ? EM_DASH : formatCountdown(fundingLeft)}</span>
                    {previewed && <span className="text-ink-muted">{" "}{t("· Preview ready. Settling opens when funding closes.")}</span>}
                  </span>
                )}
                {phase === "closed-funding" && !expired && <span>{t("Funding is closed. Solve, then settle.")}</span>}
                {expired && <span>{t("The settle window has passed. Anyone may abort this round.")}</span>}
                {settled && <span className="text-green-ink">{t("Settled in one transaction.")}</span>}
                {aborted && <span>{t("Aborted. Budgets can be claimed back.")}</span>}
              </p>
              <p className="mt-1 text-small">
                <Link href={`/audit?round=${round.address}`} data-testid="round-audit-link" className="text-ink underline underline-offset-4 hover:text-green-ink">
                  {t("Audit this round")}
                </Link>
              </p>
            </div>
            <div className="flex flex-wrap items-start justify-end gap-3 md:min-w-[22rem] max-md:justify-start">
              {!settled && !aborted && <Button variant="secondary" onClick={solve} disabled={!canSolve || !idle}>{t("Solve")}</Button>}
              {expired && (
                <Button variant="secondary" onClick={abort} loading={busy === "abort" ? "confirming" : null} disabled={busy !== null}>{t("Abort round")}</Button>
              )}
              {primary}
            </div>
          </header>

          <Sheet pad="md" className="flex flex-col gap-6">
          <section aria-label={t("Result")}>
            <div className="mb-2 min-h-8">
              {thisPreview && (
                <p
                  className="inline-block border border-dashed border-ink-muted px-3 py-1 text-colhead uppercase text-ink-muted"
                  data-testid="preview-badge"
                  data-digest={previewDigestShort}
                >
                  {t("Preview — nothing is written on-chain")}
                </p>
              )}
            </div>
            <Figure units={figure} size="figure" count instant={holdFigure} as="p" testId="figure" />
            <p className="mt-3 min-h-12 max-w-[36rem] text-body text-ink-muted max-md:min-h-24" data-testid="figure-caption">
              {closed === null
                ? settled || aborted ? t("nothing was closed.") : t("Run Solve to see what this round would close.")
                : cash === 0n
                  ? t("closed with no cash at all.")
                  : <>{t("closed with")}{" "}<span className="amount">{formatUnits(cash)}</span>{" "}{t("of cash.")}</>}
              {thisPreview && <> {t("Preview from the solver in this browser; it is made again if a budget or an invoice changes before settling.")}</>}
            </p>
            <div className="min-h-5">
              {debt.invoiced > 0n && (
                <p className="text-small text-ink-muted" data-testid="cluster-debt" data-invoiced={debt.invoiced.toString()} data-outstanding={debt.outstanding.toString()}>
                  {t("Cluster debt:")}{" "} <span className="amount">{formatUnits(debt.invoiced)}</span>{" "}{t("invoiced →")}{" "}
                  <span className="amount">{formatUnits(debt.outstanding)}</span>{" "}{t("still outstanding.")}
                </p>
              )}
            </div>
          </section>

          <RopeGraph
            nodes={ropeNodes}
            invoices={ropeInvoices}
            cycles={cycles}
            playKey={playKey}
            onPlayed={() => {
              setAnimating(false);
              sb.setClosing(false);
            }}
          />
          </Sheet>

          <Notice
            error={error}
            onRetry={phase === "funding" && busy === null && membersToFund(view).length > 0 ? undefined : () => lastRun.current?.()}
          />
          <PendingNote
            active={busy !== null && busy !== "solve"}
            what={
              busy === "fund" ? t("Depositing budgets for every member (€0 where a member brings none).")
              : busy === "settle" ? t("Settling the round in one transaction.")
              : busy === "claim" ? t("Claiming.")
              : busy === "abort" ? t("Aborting the round.")
              : ""
            }
          />
          {error && phase === "funding" && (
            <div><Button variant="secondary" onClick={() => { funded.current = null; setError(null); setRetry((n) => n + 1); }}>{t("Retry funding")}</Button></div>
          )}

        </div>

        <aside aria-label={t("Fraud desk")} className="min-w-0 self-start xl:col-start-3 xl:row-start-1">
          <FraudDesk key={round.address} locked={busy !== null} onWorking={setAttacking} />
        </aside>

        <div className="flex min-w-0 flex-col gap-8 lg:col-start-2 xl:col-span-2">
          {thisPreview && <SettlementTable fills={thisPreview.result.fills} view={view} meta={sb.meta} />}
          {settled && thisEvent && !holdFigure && (
            <SettlementTable fills={thisEvent.invoices} confirmed animate={settledHere.current === round.address} view={view} meta={sb.meta} />
          )}

          <BudgetsTable
            members={members}
            mrOf={mrOf}
            round={r}
            busy={busy}
            onClaim={claimOne}
            claimTx={(mr) => findTx(sb.meta, "claim", mr.address)?.signature ?? null}
            depositTx={(mr) => findTx(sb.meta, "deposit", mr.address)?.signature ?? null}
          />

          {settled && thisSettlement && (
            <SettlementNotices
              key={`notices-${round.address}`}
              view={view}
              settlement={thisSettlement}
              members={members}
              meta={sb.meta}
              network={sb.config?.network ?? "devnet"}
            />
          )}

          <LiquiditySlider key={round.address} base={sliderBase} />

          {settled && unclaimed.length === 0 && members.length > 0 && (
            <div className="flex items-center gap-4">
              <p className="text-small text-ink-muted">{t("Every share has been claimed.")}</p>
              <Button variant="secondary" onClick={() => router.push("/")}>{t("Back to the cluster")}</Button>
            </div>
          )}
          {settled && (
            <p className="flex items-center gap-3 text-small text-ink-muted">
              <Stamp kind="settled" size="sm" animated={false} />{" "}{t("Settlement transaction")}{" "}<TxLink sig={settleNote?.signature ?? null} />
            </p>
          )}
        </div>
      </div>
    </Page>
  );
}

function SettlementTable({ fills, confirmed = false, animate = false, view, meta }: {
  fills: readonly { invoice: string; x: bigint; prevOutstanding?: bigint }[];
  confirmed?: boolean;
  animate?: boolean;
  view: NonNullable<ReturnType<typeof useSandbox>["view"]>;
  meta: ReturnType<typeof useSandbox>["meta"];
}) {
  const t = useT();
  const reduce = useReducedMotion();
  let stampIndex = 0;
  const name = (a: string) => {
    const m = view.members.find((x) => x.address === a);
    return m ? memberName(m.data) : shortKey(a);
  };
  const invoices = new Map(view.invoices.map((i) => [i.address, i]));
  return (
    <section aria-labelledby="preview-h" className="flex flex-col gap-3">
      <h2 id="preview-h" className="font-serif text-h2">{t(confirmed ? "Invoices closed" : "What the solver would close")}</h2>
      <div className="relative overflow-x-auto overscroll-x-contain rounded-card border border-rule bg-paper-raised shadow-slip">
        <table className="w-full min-w-[40rem] border-collapse text-small" data-testid={confirmed ? "confirmed-settlement" : "preview"}>
          <thead>
            <tr className="border-b border-ink text-left text-colhead uppercase text-ink-muted">
              <th scope="col" className="h-9 px-3">{t("Invoice")}</th>
              <th scope="col" className="h-9 px-3">{t("Seller")}</th>
              <th scope="col" className="h-9 px-3">{t("Debtor")}</th>
              <th scope="col" className="h-9 px-3 text-right">{t("Outstanding")}</th>
              <th scope="col" className="h-9 px-3 pr-[6.5rem] text-right">{t("Closes")}</th>
            </tr>
          </thead>
          <tbody>
            {fills.map((f) => {
              const inv = invoices.get(f.invoice as Address);
              const stamp = confirmed && f.prevOutstanding === f.x ? stampIndex++ : null;
              const press = animate && !reduce && stamp !== null;
              return (
                <motion.tr
                  key={f.invoice}
                  className="border-b border-rule last:border-b-0"
                  initial={press ? { y: 0 } : false}
                  animate={press ? { y: [0, 2, 0] } : { y: 0 }}
                  transition={press ? { duration: STAMP_PRESS_SECONDS, delay: stamp * STAMP_STAGGER_SECONDS, times: [0, 2 / 3, 1] } : { duration: 0 }}
                >
                  <td className="h-9 px-3 font-mono text-mono-small">{meta?.invoices[f.invoice]?.invoiceNo ?? (inv ? shortKey(hex(inv.data.invKey)) : EM_DASH)}</td>
                  <td className="h-9 px-3">{inv ? name(inv.data.seller) : EM_DASH}</td>
                  <td className="h-9 px-3">{inv ? name(inv.data.debtor) : EM_DASH}</td>
                  <td className="h-9 px-3 text-right amount text-mono">{formatUnits(confirmed ? (f.prevOutstanding ?? null) : (inv?.data.outstanding ?? null))}</td>
                  <td className="relative h-9 px-3 pr-[6.5rem] text-right font-mono text-mono tabular-nums text-green-ink">
                    {formatUnits(f.x)}
                    {stamp !== null && <Stamp kind="settled" size="sm" index={stamp} animated={animate} className="absolute top-1/2 right-2 -translate-y-1/2" />}
                  </td>
                </motion.tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function BudgetsTable(props: {
  members: Keyed<Member>[];
  mrOf: Map<Address, Keyed<MemberRound>>;
  round: import("@unknot/client").Round;
  busy: Busy;
  onClaim: (m: Keyed<Member>) => void;
  claimTx: (mr: Keyed<MemberRound>) => string | null;
  depositTx: (mr: Keyed<MemberRound>) => string | null;
}) {
  const t = useT();
  const { members, mrOf, round } = props;
  const closedOut = round.state !== RoundState.Funding;
  return (
    <section aria-labelledby="budgets-h" className="flex flex-col gap-3">
      <h2 id="budgets-h" className="font-serif text-h2">{t("Budgets")}</h2>
      <div className="relative overflow-x-auto overscroll-x-contain rounded-card border border-rule bg-paper-raised shadow-slip">
        <table className="w-full min-w-[40rem] border-collapse text-small" data-testid="budgets">
          <thead>
            <tr className="border-b border-ink text-left text-colhead uppercase text-ink-muted">
              <th scope="col" className="h-9 px-3">{t("Member")}</th>
              <th scope="col" className="h-9 px-3 text-right">{t("Budget")}</th>
              <th scope="col" className="h-9 px-3 text-right">{t("Net")}</th>
              <th scope="col" className="h-9 px-3 text-right">{t("Takes out")}</th>
              <th scope="col" className="h-9 px-3">{t("Tx")}</th>
              <th scope="col" className="h-9 px-3"><span className="sr-only">{t("Claim")}</span></th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const mr = mrOf.get(m.address);
              const amount = mr ? claimAmount(round, mr.data) : null;
              const net = mr && closedOut && round.state === RoundState.Settled ? mr.data.net : null;
              return (
                <tr key={m.address} className="border-b border-rule last:border-b-0" data-member={m.address} data-claimed={mr?.data.claimed ?? ""}>
                  <th scope="row" className="h-9 px-3 text-left font-normal">{memberName(m.data)}</th>
                  <td className="h-9 px-3 text-right amount text-mono">{formatUnits(mr?.data.budget ?? null)}</td>
                  <td className="h-9 px-3 text-right amount text-mono">{formatUnits(net)}</td>
                  <td className="h-9 px-3 text-right amount text-mono">{formatUnits(amount)}</td>
                  <td className="h-9 px-3"><TxLink sig={mr ? (props.claimTx(mr) ?? props.depositTx(mr)) : null} /></td>
                  <td className="h-9 px-3 text-right">
                    {mr && amount !== null && !mr.data.claimed && (
                      <Button variant="secondary" size="sm" onClick={() => props.onClaim(m)} disabled={props.busy !== null}>
                        {t("Claim")}{" "} {formatUnits(amount)}
                      </Button>
                    )}
                    {mr?.data.claimed && <span className="text-small text-green-ink">{t("Claimed")}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** B.15: while the round is read, the page holds a sheet of the result section's size. */
function RoundSkeleton() {
  return (
    <Sheet pad="md" className="min-h-[520px]">
      <LoadingLedger rows={5} />
    </Sheet>
  );
}

/** A short stable hash of a string, only to show on the preview badge when the preview was made again. */
function hashShort(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
