"use client";

import { useT } from "@/components/LanguageProvider";

// DESIGN §8.1. The cluster: outstanding debt as the big figure, five account cards, who owes whom (the static rope
// graph, closed ropes faded, and the debt table), the ledger of every invoice, upload and the debtor's desk. Every
// figure is computed from chain accounts. The animated closing plays on the round screen.

import type { Address } from "@solana/kit";
import { InvoiceStatus, SANDBOX_ROLES } from "@unknot/client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AccountCard, Button, EmptyState, Figure, LedgerTable, LoadingLedger, Sheet, type LedgerRow } from "@/components/ui";
import { EM_DASH, formatCountdown, formatUnits, shortKey } from "@/lib/format";
import {
  debtMatrix,
  eligibleInvoices,
  hex,
  memberName,
  memberTotals,
  memberVat,
  secondsUntilEligible,
  sortMembers,
  totalOutstanding,
} from "@/lib/sandbox/derive";
import { loadDemoData, uploadSuggestion, type DemoData, type DemoInvoice } from "@/lib/sandbox/demo";
import { findTx } from "@/lib/sandbox/meta";
import { openRound } from "@/lib/sandbox/round";
import { createSandbox, planSteps, type SetupStep } from "@/lib/sandbox/setup";
import { toUiError, type UiError } from "@/lib/sandbox/tx";
import { AwaitingAcceptance } from "./AwaitingAcceptance";
import { DebtTable } from "./DebtTable";
import { InvoiceUpload } from "./InvoiceUpload";
import { Notice } from "./Notice";
import { Page } from "./Page";
import { PendingNote } from "./PendingNote";
import { RopeGraph, type RopeInvoice } from "./RopeGraph";
import { useSandbox } from "./SandboxProvider";
import { SetupProgress } from "./SetupProgress";
import { Welcome } from "./Welcome";

type Setup = { state: "idle" | "running" | "done" | "failed"; steps: SetupStep[] };

export function ClusterScreen() {
  const t = useT();
  const sb = useSandbox();
  const router = useRouter();
  const [setup, setSetup] = useState<Setup>({ state: "idle", steps: [] });
  const [error, setError] = useState<UiError | null>(null);
  const [opening, setOpening] = useState(false);
  const [invoiceCreated, setInvoiceCreated] = useState<{ cluster: Address; invoice: Address; invoiceNo: string } | null>(null);
  // What "Try again" repeats after a timeout or a dropped connection.
  const lastAction = useRef<"create" | "open">("create");
  // Synchronous guard: a second click on "Open round" before the re-render sends no second request.
  const openingRef = useRef(false);
  const view = sb.view;
  const createdInvoiceOnChain = view?.invoices.find(({ address }) => address === invoiceCreated?.invoice);
  const confirmedInvoice = invoiceCreated?.cluster === sb.cluster &&
    (!createdInvoiceOnChain || createdInvoiceOnChain.data.status === InvoiceStatus.Created)
    ? invoiceCreated?.invoiceNo
    : null;
  const creating = setup.state === "running";
  // The demo files (public/demo-ubl): the invoice left for the visitor to upload comes from them.
  const [demo, setDemo] = useState<DemoData | null>(null);
  useEffect(() => {
    let live = true;
    loadDemoData().then((d) => live && setDemo(d), () => {});
    return () => {
      live = false;
    };
  }, []);

  async function createNew() {
    if (!sb.tx) return;
    const finish = sb.beginAction();
    if (!finish) return;
    lastAction.current = "create";
    setInvoiceCreated(null);
    setError(null);
    try {
      const data = demo ?? (await loadDemoData());
      setDemo(data);
      setSetup({ state: "running", steps: planSteps(data) });
      await createSandbox(
        sb.tx,
        data,
        (steps) => setSetup((s) => ({ ...s, steps })),
        (handle) => sb.adopt(handle),
      );
      setSetup((s) => ({ ...s, state: "done" }));
    } catch (e) {
      setSetup((s) => ({ ...s, state: "failed" }));
      setError(toUiError(e));
    } finally {
      try {
        await sb.refresh(true);
      } finally {
        finish();
      }
    }
  }

  async function open() {
    if (!sb.cluster || !sb.token) {
      setError({ text: "This browser has no token for this cluster. Create a new cluster.", program: false });
      return;
    }
    if (openingRef.current) return;
    const finish = sb.beginAction();
    if (!finish) return;
    lastAction.current = "open";
    openingRef.current = true;
    setOpening(true);
    setError(null);
    try {
      await openRound(sb.token, sb.cluster, sb.now);
      await sb.refresh();
      router.push("/round");
    } catch (e) {
      setError(toUiError(e));
    } finally {
      finish();
      openingRef.current = false;
      setOpening(false);
    }
  }

  const retry = () => void (lastAction.current === "open" ? open() : createNew());

  if (!sb.ready) return <Page><ClusterSkeleton /></Page>;

  const hasCluster = !!sb.cluster && !sb.missing;
  // A cluster that is still being set up, or whose invoices are not all back from the chain yet, is partial: its
  // totals, accounts and ledger are not shown as if they were final (they would read, for a while, as half the debt).
  const syncing = sb.sync !== null && sb.sync.read < sb.sync.expected;
  const partial = creating || syncing;
  const delay = view?.cluster.data.eligibilityDelayS ?? 0n;
  const eligible = view && !partial ? eligibleInvoices(view.invoices, delay, sb.now) : [];
  const waiting = view && !partial ? secondsUntilEligible(view.invoices, delay, sb.now) : null;
  const total = view && !partial ? totalOutstanding(view.invoices) : null;
  const activeRound = view?.cluster.data.activeRound ?? 0n;
  const suggestion = demo && view && view.members.length > 0 ? uploadSuggestion(demo, view.invoices) : null;
  // A round opens with every invoice in it: none left to upload or accept, and all past the eligibility delay
  // (a round opened earlier would leave the late ones out and close less than the reference).
  const awaiting = total?.awaiting ?? 0;
  const canOpen = eligible.length > 0 && waiting === null && awaiting === 0 && suggestion === null;

  // Nothing to show yet: say what to do (DESIGN §8.1 keeps the one green button on the screen, here inside the guide).
  const relayerLow = sb.config?.relayerLow === true;
  if (!hasCluster) {
    return (
      <Page>
        <Welcome onCreate={createNew} creating={creating} disabled={!sb.tx || creating || relayerLow} waiting={!sb.tx && !sb.configError} />
        <Notice error={error} onRetry={retry} />
        <PendingNote active={creating} what={t("Creating the cluster.")} />
        {sb.missing && <EmptyState>{t("The cluster stored in this browser does not exist on this chain. Create a new one.")}</EmptyState>}
        {setup.steps.length > 0 && <SetupProgress steps={setup.steps} open={setup.state !== "done"} />}
      </Page>
    );
  }

  const eligibility =
    view && !partial && activeRound === 0n && !canOpen ? (
      suggestion ? (
        t("Upload the last demo invoice below, then accept it as its debtor.")
      ) : awaiting > 0 ? (
        <><span className="font-mono tabular-nums">{awaiting}</span> {awaiting === 1 ? t("invoice waits") : t("invoices wait")}{" "}{t("for the debtor's acceptance below.")}</>
      ) : waiting !== null ? (
        <>{t("Invoices become eligible in")}{" "}<span className="font-mono tabular-nums">{formatCountdown(waiting)}</span></>
      ) : (
        t("No accepted invoice is due yet.")
      )
    ) : null;

  return (
    <Page>
      <section className="flex items-end justify-between gap-8 max-lg:flex-col max-lg:items-start" aria-labelledby="hero-h">
        <div>
          <h1 id="hero-h" className="sr-only">{t("Cluster")}</h1>
          <p className="font-serif text-display opsz-display figures" data-testid="outstanding" data-units={total?.amount.toString() ?? ""}>
            {total ? formatUnits(total.amount) : EM_DASH}
          </p>
          <p className="text-body text-ink-muted">
            {total ? (
              <>
                {t("outstanding across")}{" "} <span className="font-mono tabular-nums">{total.count}</span> {t(total.count === 1 ? "invoice" : "invoices")}
                {total.awaiting > 0 && <> · <span className="font-mono tabular-nums">{total.awaiting}</span>{" "}{t("awaiting acceptance")}</>}
              </>
            ) : (
              partial ? t("Not final until every invoice has been read from the chain.") : t("Reading the chain.")
            )}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2 max-lg:items-start">
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" onClick={createNew} loading={creating ? "confirming" : null} disabled={!sb.tx || opening || relayerLow}>
              {t("Create new cluster")}
            </Button>
            {/* One slot for the primary action: it keeps its width while the view loads and between its two labels. */}
            <div className="min-w-[11.5rem]">
              {view ? (
                activeRound !== 0n ? (
                  <Button className="w-full" onClick={() => router.push("/round")}>{t("Go to round")}{" "}{activeRound.toString()}</Button>
                ) : (
                  // The first round opens at once (no cash). Later rounds go through the budgets screen.
                  <Button
                    className="w-full"
                    onClick={view.cluster.data.roundCounter > 0n ? () => router.push("/round/next") : open}
                    loading={opening ? "confirming" : null}
                    disabled={!canOpen || partial}
                  >
                    {t("Open round")}
                  </Button>
                )
              ) : (
                <Button className="w-full" disabled>{t("Open round")}</Button>
              )}
            </div>
          </div>
          {/* Always rendered, so the sections below never move when the line comes and goes. */}
          <p className="min-h-5 text-small text-amber-ink" data-testid={eligibility ? "eligibility" : undefined}>
            {eligibility}
          </p>
        </div>
      </section>

      <Notice error={error} onRetry={retry} />
      <PendingNote active={creating || opening} what={creating ? t("Setting up the cluster.") : t("Opening the round.")} />
      {setup.steps.length > 0 && <SetupProgress steps={setup.steps} open={setup.state !== "done"} />}

      {/* One status slot: the syncing line takes precedence over the "invoice is on-chain" line. Reserved height. */}
      <div className="min-h-5">
        {syncing && !creating && sb.sync ? (
          <p role="status" aria-live="polite" className="text-small text-ink-muted" data-testid="syncing" data-read={sb.sync.read} data-expected={sb.sync.expected}>
            {t("Syncing with")} {sb.config?.network === "localnet" ? t("localnet") : "devnet"}:{" "}
            {t("{0} of {1} invoices read. Totals appear once all of them are in.", sb.sync.read, sb.sync.expected)}
          </p>
        ) : confirmedInvoice ? (
          <p role="status" className="text-small text-green-ink" data-testid="invoice-created">
            {t("Invoice")}{" "} <span className="font-mono">{confirmedInvoice}</span>{" "}{t("is on-chain. The debtor accepts it in the desk below.")}
          </p>
        ) : null}
      </div>
      {(!view || partial) && <ClusterSkeleton />}
      {view && !partial && sb.cluster && (
        <ClusterBody
          suggestion={confirmedInvoice ? null : suggestion}
          onUpload={() => setInvoiceCreated(null)}
          onCreated={(invoice, invoiceNo) => setInvoiceCreated({ cluster: view.clusterAddress, invoice, invoiceNo })}
        />
      )}
    </Page>
  );
}

function ClusterBody({ suggestion, onUpload, onCreated }: {
  suggestion: DemoInvoice | null;
  onUpload: () => void;
  onCreated: (invoice: Address, invoiceNo: string) => void;
}) {
  const t = useT();
  const sb = useSandbox();
  const view = sb.view!;
  const preferred = sb.signers ? SANDBOX_ROLES.map((r) => sb.signers![r].ops.address as string) : [];
  const members = sortMembers(view.members, preferred);
  const totals = memberTotals(members, view.invoices);
  const nameOf = (address: string) => {
    const m = members.find((x) => x.address === address);
    return m ? memberName(m.data) : EM_DASH;
  };
  const cells = debtMatrix(members, view.invoices);
  // Static rope graph (SPEC "Küme paneli"): one rope per accepted invoice, thickness = what is still outstanding.
  const ropeNodes = members.map((m) => ({ id: m.address as string, name: memberName(m.data) }));
  const ropeInvoices: RopeInvoice[] = view.invoices
    .filter((i) => i.data.status === InvoiceStatus.Accepted)
    .map((i) => ({ id: i.address, debtor: i.data.debtor, seller: i.data.seller, before: i.data.outstanding, after: i.data.outstanding }));
  const settleTx = findTx(sb.meta, "settle")?.signature ?? null;

  const rows: LedgerRow[] = [...view.invoices]
    .sort((a, b) => Number(a.data.dueTs - b.data.dueTs))
    .map(({ address, data: inv }) => ({
      id: address,
      date: Number(inv.dueTs),
      invoice: sb.meta?.invoices[address]?.invoiceNo ?? shortKey(hex(inv.invKey)),
      seller: nameOf(inv.seller),
      debtor: nameOf(inv.debtor),
      debit: inv.amount,
      credit: inv.amount - inv.outstanding,
      outstanding: inv.outstanding,
      settled: inv.status === InvoiceStatus.Accepted && inv.outstanding === 0n,
      txSig: inv.outstanding < inv.amount ? (settleTx ?? findTx(sb.meta, "invoice", address)?.signature) : findTx(sb.meta, "invoice", address)?.signature,
    }));

  return (
    <>
      <section aria-labelledby="accounts-h" className="flex flex-col gap-4">
        <h2 id="accounts-h" className="font-serif text-h2">{t("Accounts")}</h2>
        {members.length === 0 ? (
          <LoadingLedger rows={2} />
        ) : (
          <ul className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-5" data-testid="accounts">
            {members.map((m) => {
              const t = totals.get(m.address);
              return (
                <li key={m.address}>
                  <AccountCard name={memberName(m.data)} vat={memberVat(m.data) || null} owes={t?.owes ?? null} owed={t?.owed ?? null} />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 min-[1200px]:grid-cols-12">
        <section aria-labelledby="debt-h" className="flex min-w-0 flex-col gap-4 min-[1200px]:col-span-7">
          <h2 id="debt-h" className="font-serif text-h2">{t("Who owes whom")}</h2>
          <RopeGraph nodes={ropeNodes} invoices={ropeInvoices} cycles={null} playKey={null} />
          <DebtTable names={members.map((m) => memberName(m.data))} cells={cells} />
        </section>
        <div className="min-w-0 min-[1200px]:col-span-5">
          <InvoiceUpload suggested={suggestion} onUpload={onUpload} onCreated={onCreated} />
        </div>
      </div>

      <section aria-labelledby="ledger-h" className="flex flex-col gap-4">
        <h2 id="ledger-h" className="font-serif text-h2">{t("Ledger")}</h2>
        {rows.length === 0 ? (
          <EmptyState>{t("No invoices yet. Upload a Peppol UBL file to start.")}</EmptyState>
        ) : (
          <>
            <LedgerTable rows={rows} caption={t("Every invoice of the cluster. Date is the due date.")} />
            <p className="text-small text-ink-muted">{t("Date is the due date. Credit is what has been set off so far.")}</p>
          </>
        )}
      </section>

      <AwaitingAcceptance />
    </>
  );
}

/** B.15: while the chain is read, the hero's sheet and five empty slips already have their final size. */
function ClusterSkeleton() {
  const t = useT();
  return (
    <>
      <Sheet stack={2} pad="lg" className="min-h-[520px]" aria-hidden="true">
        <p className="text-label text-ink-muted">{t("Outstanding")}</p>
        <Figure units={null} size="hero" />
        <p className="mt-2 min-h-6 text-body text-ink-muted">{t("Reading the chain.")}</p>
        <div className="mt-8 aspect-[720/440] w-full">
          <LoadingLedger rows={4} className="h-full" />
        </div>
      </Sheet>
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-3 xl:grid-cols-5" aria-hidden="true">
        {Array.from({ length: 5 }, (_, i) => (
          <li key={i} className="h-[13rem] rounded-card border border-rule bg-paper-raised shadow-slip" />
        ))}
      </ul>
    </>
  );
}
