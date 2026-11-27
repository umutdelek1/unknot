"use client";

// DESIGN §8.2. Round: rail on the left; in the main column the round's state, the big figure, the solver preview, the
// budgets and the single green action of the moment: Settle in one transaction, then the claims.
// open_round → deposit_budget for every member (0 included, automatic) → Solve (browser) → Settle (server, solver key) → Claim.

import { RoundState, type Keyed, type Member, type MemberRound, type SettlementPlan } from "@unknot/client";
import type { Address } from "@solana/kit";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, EmptyState, LoadingLedger, RoundRail, Stamp, TxLink, type RoundRailStep } from "@/components/ui";
import { EM_DASH, formatCountdown, formatUnits, shortKey } from "@/lib/format";
import {
  cashUsed,
  claimAmount,
  hex,
  memberName,
  railCurrent,
  roundPhase,
  secondsLeft,
  sortMembers,
} from "@/lib/sandbox/derive";
import { findTx } from "@/lib/sandbox/meta";
import { abortExpiredRound, claimFor, depositZeroBudgets, membersToFund, settle, solvePreview } from "@/lib/sandbox/round";
import { toUiError, type UiError } from "@/lib/sandbox/tx";
import { SANDBOX_ROLES } from "@unknot/client";
import { CountingAmount } from "./CountingAmount";
import { Notice } from "./Notice";
import { useSandbox } from "./SandboxProvider";

type Busy = null | "fund" | "solve" | "settle" | "claim" | "abort";

export function RoundScreen() {
  const sb = useSandbox();
  const router = useRouter();
  const view = sb.view;
  const round = view?.round ?? null;
  const [preview, setPreview] = useState<{ round: Address; plan: SettlementPlan } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [retry, setRetry] = useState(0);
  const funded = useRef<string | null>(null);
  // Synchronous guard: a second click before React re-renders the disabled button sends nothing.
  const inFlight = useRef(false);

  const phase = round ? roundPhase(round.data, sb.now) : null;

  // Funding is automatic: every member without a MemberRound deposits 0, once per round.
  useEffect(() => {
    if (!view || !round || phase !== "funding" || !sb.signers || !sb.tx) return;
    if (membersToFund(view).length === 0 || funded.current === `${round.address}:${retry}`) return;
    funded.current = `${round.address}:${retry}`;
    setBusy("fund");
    setError(null);
    depositZeroBudgets(sb.tx, view, sb.signers)
      .then(() => sb.refresh())
      .catch((e: unknown) => setError(toUiError(e)))
      .finally(() => setBusy(null));
  }, [view, round, phase, sb, retry]);

  if (!sb.ready) return <Page><LoadingLedger rows={4} /></Page>;
  if (!sb.cluster || sb.missing) {
    return (
      <Page>
        <EmptyState action={<Button variant="secondary" onClick={() => router.push("/")}>Go to the cluster</Button>}>
          No cluster is open in this browser.
        </EmptyState>
      </Page>
    );
  }
  if (!view) return <Page><LoadingLedger rows={5} /></Page>;
  if (!round) {
    return (
      <Page>
        <EmptyState action={<Button variant="secondary" onClick={() => router.push("/")}>Go to the cluster</Button>}>
          No round has been opened yet. Open one from the cluster screen.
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
  const previewed = thisPreview !== null;
  const unclaimed = members.filter((m) => {
    const mr = mrOf.get(m.address);
    return mr && !mr.data.claimed;
  });

  const closed = settled ? r.totalX : thisPreview ? thisPreview.result.closed : null;
  const cash = settled ? cashUsed(view.memberRounds) : thisPreview ? thisPreview.result.cashUsed : null;
  const fundingLeft = secondsLeft(r.fundingDeadline, sb.now);
  const settleLeft = secondsLeft(r.settleDeadline, sb.now);
  const expired = phase === "closed-funding" && settleLeft === 0;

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

  async function run(kind: Exclude<Busy, null>, fn: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(toUiError(e));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  const solve = () =>
    run("solve", async () => {
      if (!sb.rpc) return;
      setPreview({ round: round.address, plan: await solvePreview(sb.rpc, round.address) });
    });

  const settleNow = () =>
    run("settle", async () => {
      await settle(view.clusterAddress, round.address, sb.now);
      await sb.refresh();
    });

  const claimOne = (m: Keyed<Member>) =>
    run("claim", async () => {
      if (!sb.tx) return;
      await claimFor(sb.tx, view, m);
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
    });

  const abort = () =>
    run("abort", async () => {
      if (!sb.tx || !sb.signers) return;
      await abortExpiredRound(sb.tx, view, round, sb.signers);
      await sb.refresh();
    });

  // The one green button of this moment.
  const primary = (() => {
    if (phase === "closed-funding" && !expired)
      return <Button onClick={settleNow} loading={busy === "settle" ? "confirming" : null} disabled={!previewed || busy !== null}>Settle in one transaction</Button>;
    if ((settled || aborted) && unclaimed.length > 0)
      return <Button onClick={claimAll} loading={busy === "claim" ? "confirming" : null} disabled={busy !== null}>Claim for all members</Button>;
    return null;
  })();

  return (
    <Page>
      <div className="grid grid-cols-[14rem_1fr] gap-12">
        <aside>
          <RoundRail current={railCurrent(r, sb.now, previewed, view.memberRounds, members.length)} steps={steps} />
        </aside>

        <div className="flex min-w-0 flex-col gap-8">
          <header className="flex items-start justify-between gap-6">
            <div>
              <h1 className="font-serif text-h1">
                Round <span className="font-mono tabular-nums text-h2" data-testid="round-id">{r.id.toString()}</span>
              </h1>
              <p className="mt-1 text-body" data-testid="round-status">
                {phase === "funding" && (
                  <span className="text-amber-ink">
                    Funding closes in <span className="font-mono tabular-nums">{fundingLeft === null ? EM_DASH : formatCountdown(fundingLeft)}</span>
                  </span>
                )}
                {phase === "closed-funding" && !expired && <span>Funding is closed. Solve, then settle.</span>}
                {expired && <span>The settle window has passed. Anyone may abort this round.</span>}
                {settled && <span className="text-green-ink">Settled in one transaction.</span>}
                {aborted && <span>Aborted. Budgets can be claimed back.</span>}
              </p>
            </div>
            <div className="flex gap-3">
              {phase === "closed-funding" && !expired && (
                <Button variant="secondary" onClick={solve} disabled={busy !== null}>Solve</Button>
              )}
              {expired && (
                <Button variant="secondary" onClick={abort} loading={busy === "abort" ? "confirming" : null} disabled={busy !== null}>Abort round</Button>
              )}
              {primary}
            </div>
          </header>

          <section aria-label="Result">
            <p className="font-serif text-display opsz-display figures"><CountingAmount units={closed} /></p>
            <p className="text-body text-ink-muted" data-testid="figure-caption">
              {closed === null
                ? settled || aborted ? "nothing was closed." : "Run Solve to see what this round would close."
                : cash === 0n
                  ? "closed with no cash at all."
                  : <>closed with <span className="font-mono tabular-nums">{formatUnits(cash)}</span> of cash.</>}
              {thisPreview && " Preview from the solver in this browser; nothing is written yet."}
            </p>
          </section>

          <Notice error={error} />
          {busy === "fund" && <p className="text-small text-ink-muted" role="status">Depositing budgets for every member (€0 where a member brings none)…</p>}
          {error && phase === "funding" && (
            <div><Button variant="secondary" onClick={() => { funded.current = null; setRetry((n) => n + 1); }}>Retry funding</Button></div>
          )}

          {thisPreview && <PreviewTable plan={thisPreview} view={view} meta={sb.meta} />}

          <BudgetsTable
            members={members}
            mrOf={mrOf}
            round={r}
            busy={busy}
            onClaim={claimOne}
            claimTx={(mr) => findTx(sb.meta, "claim", mr.address)?.signature ?? null}
            depositTx={(mr) => findTx(sb.meta, "deposit", mr.address)?.signature ?? null}
          />

          {settled && unclaimed.length === 0 && members.length > 0 && (
            <div className="flex items-center gap-4">
              <p className="text-small text-ink-muted">Every share has been claimed.</p>
              <Button variant="secondary" onClick={() => router.push("/")}>Back to the cluster</Button>
            </div>
          )}
          {settled && (
            <p className="flex items-center gap-3 text-small text-ink-muted">
              <Stamp kind="settled" size="sm" animated={false} /> Settlement transaction <TxLink sig={settleNote?.signature ?? null} />
            </p>
          )}
        </div>
      </div>
    </Page>
  );
}

function PreviewTable({ plan, view, meta }: { plan: SettlementPlan; view: NonNullable<ReturnType<typeof useSandbox>["view"]>; meta: ReturnType<typeof useSandbox>["meta"] }) {
  const name = (a: string) => {
    const m = view.members.find((x) => x.address === a);
    return m ? memberName(m.data) : shortKey(a);
  };
  const invoices = new Map(view.invoices.map((i) => [i.address, i]));
  return (
    <section aria-labelledby="preview-h" className="flex flex-col gap-3">
      <h2 id="preview-h" className="font-serif text-h2">What the solver would close</h2>
      <div className="rounded-card border border-rule bg-paper-raised">
        <table className="w-full border-collapse text-small" data-testid="preview">
          <thead>
            <tr className="border-b border-ink text-left text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">
              <th scope="col" className="h-8 px-3">Invoice</th>
              <th scope="col" className="h-8 px-3">Seller</th>
              <th scope="col" className="h-8 px-3">Debtor</th>
              <th scope="col" className="h-8 px-3 text-right">Outstanding</th>
              <th scope="col" className="h-8 px-3 text-right">Closes</th>
            </tr>
          </thead>
          <tbody>
            {plan.result.fills.map((f) => {
              const inv = invoices.get(f.invoice as Address);
              return (
                <tr key={f.invoice} className="border-b border-rule last:border-b-0">
                  <td className="h-8 px-3 font-mono text-mono-small">{meta?.invoices[f.invoice]?.invoiceNo ?? (inv ? shortKey(hex(inv.data.invKey)) : EM_DASH)}</td>
                  <td className="h-8 px-3">{inv ? name(inv.data.seller) : EM_DASH}</td>
                  <td className="h-8 px-3">{inv ? name(inv.data.debtor) : EM_DASH}</td>
                  <td className="h-8 px-3 text-right font-mono text-mono tabular-nums">{formatUnits(inv?.data.outstanding ?? null)}</td>
                  <td className="h-8 px-3 text-right font-mono text-mono tabular-nums text-green-ink">{formatUnits(f.x)}</td>
                </tr>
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
  const { members, mrOf, round } = props;
  const closedOut = round.state !== RoundState.Funding;
  return (
    <section aria-labelledby="budgets-h" className="flex flex-col gap-3">
      <h2 id="budgets-h" className="font-serif text-h2">Budgets</h2>
      <div className="rounded-card border border-rule bg-paper-raised">
        <table className="w-full border-collapse text-small" data-testid="budgets">
          <thead>
            <tr className="border-b border-ink text-left text-label font-semibold uppercase tracking-[0.08em] text-ink-muted">
              <th scope="col" className="h-8 px-3">Member</th>
              <th scope="col" className="h-8 px-3 text-right">Budget</th>
              <th scope="col" className="h-8 px-3 text-right">Net</th>
              <th scope="col" className="h-8 px-3 text-right">Takes out</th>
              <th scope="col" className="h-8 px-3">Tx</th>
              <th scope="col" className="h-8 px-3"><span className="sr-only">Claim</span></th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const mr = mrOf.get(m.address);
              const amount = mr ? claimAmount(round, mr.data) : null;
              const net = mr && closedOut && round.state === RoundState.Settled ? mr.data.net : null;
              return (
                <tr key={m.address} className="border-b border-rule last:border-b-0" data-member={m.address} data-claimed={mr?.data.claimed ?? ""}>
                  <th scope="row" className="h-8 px-3 text-left font-normal">{memberName(m.data)}</th>
                  <td className="h-8 px-3 text-right font-mono text-mono tabular-nums">{formatUnits(mr?.data.budget ?? null)}</td>
                  <td className="h-8 px-3 text-right font-mono text-mono tabular-nums">{formatUnits(net)}</td>
                  <td className="h-8 px-3 text-right font-mono text-mono tabular-nums">{formatUnits(amount)}</td>
                  <td className="h-8 px-3"><TxLink sig={mr ? (props.claimTx(mr) ?? props.depositTx(mr)) : null} /></td>
                  <td className="h-8 px-3 text-right">
                    {mr && amount !== null && !mr.data.claimed && (
                      <Button variant="secondary" className="h-8! px-3!" onClick={() => props.onClaim(m)} disabled={props.busy !== null}>
                        Claim {formatUnits(amount)}
                      </Button>
                    )}
                    {mr?.data.claimed && <span className="text-small text-green-ink">Claimed</span>}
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

function Page({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex max-w-page flex-col gap-12 px-6 py-12">{children}</main>;
}
