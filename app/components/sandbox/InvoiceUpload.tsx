"use client";

import { useT } from "@/components/LanguageProvider";

import type { Address } from "@solana/kit";
import { toHex } from "@unknot/ubl";
import { useState } from "react";
import { Button, InvoiceSlip, UblDropzone } from "@/components/ui";
import { DEMO_UBL_BASE, type DemoInvoice } from "@/lib/sandbox/demo";
import { daysSinceDue, memberName } from "@/lib/sandbox/derive";
import { createInvoice, planUpload, signersOf, UploadError, type UploadPlan } from "@/lib/sandbox/invoices";
import { toUiError, type UiError } from "@/lib/sandbox/tx";
import { Notice } from "./Notice";
import { useSandbox } from "./SandboxProvider";
import { track } from "@/lib/analytics";

type Phase = { name: "idle" } | { name: "plan"; plan: UploadPlan };

/**
 * UBL XML in → parsed by @unknot/ubl → shown as a slip → create_invoice with the seller's ops key (DESIGN §7.13).
 * The slip shows the names the operator registered on chain; what the file writes is shown separately, as unverified.
 */
export function InvoiceUpload({ suggested, onUpload, onCreated }: {
  suggested: DemoInvoice | null;
  onUpload: () => void;
  onCreated: (invoice: Address, invoiceNo: string) => void;
}) {
  const t = useT();
  const sb = useSandbox();
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [error, setError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropKey, setDropKey] = useState(0);
  const view = sb.view;
  const ready = !!view && view.members.length > 0 && !!sb.tx && !!sb.signers;

  async function take(file: File, source: "suggested" | "own_file" = "own_file") {
    if (!view || !sb.cluster || busy) return;
    onUpload();
    track("invoice_file_selected", { source });
    setError(null);
    try {
      const plan = await planUpload(new Uint8Array(await file.arrayBuffer()), sb.cluster, view.members, view.invoices);
      setPhase({ name: "plan", plan });
      setDropKey((k) => k + 1);
    } catch (e) {
      setPhase({ name: "idle" });
      setError(e instanceof UploadError ? { text: e.message, program: false, localized: { key: e.key, values: e.values } } : toUiError(e));
    }
  }

  async function create(plan: UploadPlan) {
    const signers = sb.tx && sb.cluster ? signersOf(plan.seller, sb.signers) : null;
    if (!sb.tx || !sb.cluster || !signers) {
      setError({ text: "This browser does not hold the seller's key for this cluster.", program: false });
      return;
    }
    const finish = sb.beginAction();
    if (!finish) return;
    setBusy(true);
    setError(null);
    try {
      await createInvoice(sb.tx, sb.cluster, plan, signers);
      track("invoice_created");
      onCreated(plan.invoice, plan.parsed.invoiceNo);
      setPhase({ name: "idle" });
      await sb.refresh();
    } catch (e) {
      track("action_failed", { action: "invoice_create" });
      setError(toUiError(e));
    } finally {
      finish();
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="upload-h" className="flex flex-col gap-4">
      <h2 id="upload-h" className="font-serif text-h2">{t("Upload an invoice")}</h2>
      {phase.name === "plan" ? (
        <PlanView plan={phase.plan} now={sb.now} busy={busy} onCreate={() => create(phase.plan)} onCancel={() => setPhase({ name: "idle" })} />
      ) : (
        <>
          {ready && suggested && !busy && (
            <div className="flex flex-col gap-3 bg-paper-sunk px-4 py-3 text-small" data-testid="upload-suggestion" data-file={suggested.file}>
              <p>
                {t("One demo invoice is left for you:")}{" "} <span className="font-mono">{suggested.parsed.invoiceNo}</span>{t(", a Peppol BIS 3 UBL compatible file. Drop it here, or take it straight from the demo files.")}
              </p>
              <div className="flex items-center gap-4">
                <Button
                  variant="secondary"
                  data-testid="upload-suggested"
                  onClick={() => void take(new File([suggested.bytes as BlobPart], suggested.file, { type: "application/xml" }), "suggested")}
                >
                  {t("Use")}{" "} {suggested.file}
                </Button>
                <a className="underline underline-offset-2" href={`${DEMO_UBL_BASE}/${suggested.file}`} download={suggested.file}>
                  {t("Download the XML")}
                </a>
              </div>
            </div>
          )}
          <UblDropzone key={dropKey} onFile={(file) => void take(file)} disabled={!ready || busy} />
          {!ready && <p className="text-small text-ink-muted">{t("Create a cluster to upload invoices.")}</p>}
        </>
      )}
      <Notice error={error} />
    </section>
  );
}

function PlanView({ plan, now, busy, onCreate, onCancel }: { plan: UploadPlan; now: number | null; busy: boolean; onCreate: () => void; onCancel: () => void }) {
  const t = useT();
  const { parsed, seller, debtor, fileNames } = plan;
  return (
    <div className="flex max-w-sm flex-col gap-4">
      <InvoiceSlip
        writeIn
        className="w-full"
        status="created"
        invoiceNo={parsed.invoiceNo}
        seller={memberName(seller.data)}
        debtor={memberName(debtor.data)}
        amount={parsed.amount}
        dueDate={parsed.dueDate}
        daysOverdue={daysSinceDue(parsed.dueTs, now)}
        ublHash={toHex(parsed.ublHash)}
      />
      <FileText seller={fileNames.seller} onChain={memberName(seller.data)} />
      {plan.duplicate && (
        <p role="alert" className="bg-paper-sunk px-4 py-3 text-small">
          {t("This invoice number is already registered for the seller. The program would refuse it as")}{" "} <span className="font-mono">DuplicateInvoice</span>.
        </p>
      )}
      <div className="flex gap-3">
        <Button variant="secondary" onClick={onCreate} loading={busy ? "confirming" : null} disabled={plan.duplicate}>
          {t("Create invoice")}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          {t("Drop another file")}
        </Button>
      </div>
    </div>
  );
}

/** What the file says about the seller: secondary, marked, and flagged when it differs from the chain. */
export function FileText({ seller, onChain }: { seller: string | null; onChain: string | null }) {
  const t = useT();
  if (!seller) return null;
  const differs = onChain !== null && seller.trim().toLowerCase() !== onChain.trim().toLowerCase();
  return (
    <p className="text-small text-ink-muted" data-testid="file-text">
      {t("Name in the file, not verified:")}{" "} <span className="font-mono">{seller}</span>
      {differs && <span className="ml-2 font-medium text-amber-ink">{t("differs from the name on-chain")}</span>}
    </p>
  );
}
