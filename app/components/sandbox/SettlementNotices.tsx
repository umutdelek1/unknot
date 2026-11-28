"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { localizeText } from "@/lib/i18n";

// Per-member files for a settled round, built in this browser from chain data (accounts and the RoundSettled event):
//   - a zip of Peppol BIS Invoice Responses (UBL ApplicationResponse, status PD) for the member's closed invoices,
//   - a settlement notice as PDF.
// Nothing is uploaded. Wording: "Peppol BIS 3 UBL compatible" only (CLAUDE.md).

import type { Address } from "@solana/kit";
import type { Keyed, Member } from "@unknot/client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { downloadFile, slug } from "@/lib/notices/download";
import { responseFiles } from "@/lib/notices/invoiceResponse";
import { noticeFor, type SettlementFacts } from "@/lib/notices/model";
import { buildNoticePdf } from "@/lib/notices/pdf";
import { makeZip } from "@/lib/notices/zip";
import { EM_DASH } from "@/lib/format";
import { memberName } from "@/lib/sandbox/derive";
import type { Meta } from "@/lib/sandbox/meta";
import type { Settlement } from "@/lib/sandbox/round";
import type { ChainView } from "@/lib/sandbox/chain";

const fontFromServer = async (file: string) => {
  const res = await fetch(`/pdf-fonts/${file}`);
  if (!res.ok) throw new Error(`Could not load the font ${file} (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
};

export function SettlementNotices({
  view,
  settlement,
  members,
  meta,
  network,
}: {
  view: ChainView;
  settlement: Settlement;
  members: Keyed<Member>[];
  meta: Meta | null;
  network: string;
}) {
  const { language, t } = useLanguage();
  const round = view.round;
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  if (!round) return null;

  const facts: SettlementFacts = {
    round,
    event: settlement.event,
    signature: settlement.signature,
    settledAt: settlement.blockTime,
    members: view.members,
    invoices: view.invoices,
    memberRounds: view.memberRounds,
    invoiceNoOf: (a: Address) => meta?.invoices[a]?.invoiceNo ?? null,
  };
  const roundNo = round.data.id;

  async function run(key: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(key);
    setFailure(null);
    try {
      await fn();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="notices-h" className="flex flex-col gap-3" data-testid="notices-section">
      <div>
        <h2 id="notices-h" className="font-serif text-h2">{t("Settlement notices")}</h2>
        <p className="mt-1 max-w-[62ch] text-small text-ink-muted">
          {t("Built in this browser from the settled round on chain; nothing is uploaded. The zip holds one Invoice Response per closed invoice (status PD), Peppol BIS 3 UBL compatible. The PDF lists the invoices, what each closed, the counterparty, the settlement transaction and what remains.")}
        </p>
      </div>
      <div className="relative overflow-x-auto overscroll-x-contain rounded-card border border-rule bg-paper-raised shadow-slip">
        <table className="w-full min-w-[36rem] border-collapse text-small" data-testid="notices">
          <thead>
            <tr className="border-b border-ink text-left text-colhead uppercase text-ink-muted">
              <th scope="col" className="h-8 px-3">{t("Member")}</th>
              <th scope="col" className="h-8 px-3 text-right">{t("Invoices closed")}</th>
              <th scope="col" className="h-8 px-3"><span className="sr-only">{t("Downloads")}</span></th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => {
              const notice = noticeFor(facts, m);
              const name = memberName(m.data);
              const rows = notice?.rows ?? [];
              const { files, missing } = responseFiles(
                { roundNo, signature: settlement.signature, settledAt: settlement.blockTime ?? 0 },
                rows,
              );
              const canZip = settlement.blockTime !== null && files.length > 0;
              const base = `unknot-round-${roundNo}-${slug(name)}`;
              return (
                <tr key={m.address} className="border-b border-rule last:border-b-0" data-member={m.address} data-count={rows.length} data-files={files.length}>
                  <th scope="row" className="h-12 px-3 text-left font-normal">{name}</th>
                  <td className="h-12 px-3 text-right font-mono text-mono tabular-nums">
                    {notice ? rows.length : EM_DASH}
                    {missing.length > 0 && (
                      <span className="ml-2 font-sans text-small text-ink-muted" data-testid="notice-missing">
                        {missing.length}{" "}{t("without a known invoice number")}
                      </span>
                    )}
                  </td>
                  <td className="h-12 px-3">
                    <div className="flex justify-end gap-3">
                      <Button
                        variant="secondary"
                        className="h-8! px-3!"
                        data-testid="download-responses"
                        disabled={!canZip || busy !== null}
                        onClick={() =>
                          run(`${m.address}:zip`, async () => {
                            const bytes = makeZip(
                              files.map((f) => ({ path: f.path, data: new TextEncoder().encode(f.xml) })),
                              settlement.blockTime ?? 0,
                            );
                            downloadFile(`${base}-invoice-responses.zip`, bytes, "application/zip");
                          })
                        }
                      >
                        {t("Invoice Responses (.zip)")}
                      </Button>
                      <Button
                        variant="secondary"
                        className="h-8! px-3!"
                        data-testid="download-notice"
                        disabled={!notice || busy !== null}
                        onClick={() =>
                          run(`${m.address}:pdf`, async () => {
                            if (!notice) return;
                            const bytes = await buildNoticePdf(
                              notice,
                              {
                                signature: settlement.signature,
                                roundAddress: round.address,
                                clusterAddress: view.clusterAddress,
                                settledAt: settlement.blockTime,
                                network,
                                origin: location.origin,
                              },
                              fontFromServer,
                            );
                            downloadFile(`${base}-settlement-notice.pdf`, bytes, "application/pdf");
                          })
                        }
                      >
                        {busy === `${m.address}:pdf` ? t("Building…") : t("Notice (.pdf)")}
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {failure && (
        <p role="alert" className="bg-paper-sunk px-4 py-3 font-mono text-mono-small text-ink" data-testid="notices-error">
          {localizeText(language, t, failure, "Could not prepare the download. Try again.")}
        </p>
      )}
    </section>
  );
}
