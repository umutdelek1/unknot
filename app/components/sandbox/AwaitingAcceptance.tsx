"use client";

import { useT } from "@/components/LanguageProvider";

import { useState } from "react";
import type { Address } from "@solana/kit";
import { InvoiceStatus, type Invoice, type Keyed } from "@unknot/client";
import { Button, EmptyState, InvoiceSlip } from "@/components/ui";
import { shortKey } from "@/lib/format";
import { daysSinceDue, hex, memberName, slipState } from "@/lib/sandbox/derive";
import { acceptInvoice, sellerNameOnChain, signersOf } from "@/lib/sandbox/invoices";
import { toUiError, type UiError } from "@/lib/sandbox/tx";
import { FileText } from "./InvoiceUpload";
import { Notice } from "./Notice";
import { useSandbox } from "./SandboxProvider";
import { track } from "@/lib/analytics";

/**
 * The debtor's desk: invoices to accept, and accepted ones counting down to eligibility on the chain clock.
 * Amount, due date and the seller's name are read from chain (Member.name); the file's own text is secondary and marked.
 */
export function AwaitingAcceptance() {
  const t = useT();
  const sb = useSandbox();
  const view = sb.view;
  const [busy, setBusy] = useState<Address | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  if (!view) return null;

  const delay = view.cluster.data.eligibilityDelayS;
  const items = view.invoices
    .map((inv) => ({ inv, slip: slipState(inv.data, delay, sb.now) }))
    .filter(({ slip }) => slip.status === "created" || slip.status === "eligible")
    .sort((a, b) => Number(a.inv.data.dueTs - b.inv.data.dueTs));

  async function accept(inv: Keyed<Invoice>) {
    const debtor = view!.members.find((m) => m.address === inv.data.debtor);
    const signers = debtor ? signersOf(debtor, sb.signers) : null;
    if (!sb.tx || !sb.cluster || !debtor || !signers) {
      setError({ text: "This browser does not hold the debtor's key for this cluster.", program: false });
      return;
    }
    const finish = sb.beginAction();
    if (!finish) return;
    setBusy(inv.address);
    setError(null);
    try {
      await acceptInvoice(sb.tx, sb.cluster, inv, debtor, signers);
      track("invoice_accepted");
      await sb.refresh();
    } catch (e) {
      track("action_failed", { action: "invoice_accept" });
      setError(toUiError(e));
    } finally {
      finish();
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="desk-h" className="flex flex-col gap-4">
      <div>
        <h2 id="desk-h" className="font-serif text-h2">{t("Debtor's desk")}</h2>
        <p className="text-small text-ink-muted">{t("Amounts, due dates and the seller's name below are read from the chain, not from the file.")}</p>
      </div>
      <Notice error={error} />
      {items.length === 0 ? (
        <EmptyState>{t("Nothing is waiting for acceptance or eligibility.")}</EmptyState>
      ) : (
        <ul className="grid grid-cols-3 gap-6" data-testid="desk">
          {items.map(({ inv, slip }) => {
            const note = sb.meta?.invoices[inv.address];
            const sellerName = sellerNameOnChain(inv.data, view.members);
            const debtorName = view.members.find((m) => m.address === inv.data.debtor);
            return (
              <li key={inv.address} className="flex flex-col gap-3" data-invoice={inv.address}>
                <InvoiceSlip
                  invoiceNo={note?.invoiceNo ?? shortKey(hex(inv.data.invKey))}
                  seller={sellerName}
                  debtor={debtorName ? memberName(debtorName.data) : null}
                  amount={inv.data.amount}
                  dueDate={Number(inv.data.dueTs)}
                  daysOverdue={daysSinceDue(inv.data.dueTs, sb.now)}
                  ublHash={hex(inv.data.ublHash)}
                  status={slip.status}
                  eligibleInSeconds={slip.eligibleInSeconds}
                />
                <FileText seller={note?.fileSeller ?? null} onChain={sellerName} />
                {inv.data.status === InvoiceStatus.Created && (
                  <div>
                    <Button variant="secondary" onClick={() => accept(inv)} loading={busy === inv.address ? "confirming" : null} disabled={busy !== null}>
                      {t("Accept invoice")}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
