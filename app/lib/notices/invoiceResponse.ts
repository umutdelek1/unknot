// Peppol BIS Invoice Response (transaction T111, UBL ApplicationResponse-2) for an invoice that a round closed.
//
// Structure and codes follow the OpenPeppol "Invoice Response" BIS (OpenPeppol/poacc-upgrade-3):
//   - CustomizationID urn:fdc:peppol.eu:poacc:trns:invoice_response:3, ProfileID urn:fdc:peppol.eu:poacc:bis:invoice_response:3
//   - Response/ResponseCode PD ("Paid"; UNCL4343 subset). The invoice is closed by set-off, not by a bank payment.
//   - a partial close adds Status/StatusReasonCode PPD ("Partially Paid", OPStatusReason) with the mandatory
//     StatusReason (rule PEPPOL-T111-R004), and the remaining amount goes into cbc:Note as well.
//   - the settlement transaction's signature is the reference: it is written in the Note.
// Sender is the invoice's debtor (the buyer answers), receiver its seller. Nothing is sent anywhere: the files
// are built in the browser for the member to keep.
// Relative imports only, so node:test can load this file.

import type { ClosedInvoice } from "./model.ts";

export const CUSTOMIZATION_ID = "urn:fdc:peppol.eu:poacc:trns:invoice_response:3";
export const PROFILE_ID = "urn:fdc:peppol.eu:poacc:bis:invoice_response:3";
/** EAS code list: 9925 = Belgium VAT number. */
const EAS_BE_VAT = "9925";

export interface ResponseContext {
  roundNo: bigint;
  /** Signature of the settle_round transaction. */
  signature: string;
  /** Chain time of that transaction, unix seconds. */
  settledAt: number;
}

const escapeXml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** 6-decimal units → "1234.50" (always two decimals; amounts are cent multiples). */
export function plainAmount(units: bigint): string {
  const cents = units / 10_000n;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}

function endpoint(vat: string): string {
  // Peppol writes the country prefix of a VAT endpoint in lower case (9925:be0123456789).
  return vat.replace(/^[A-Za-z]{2}/, (c) => c.toLowerCase());
}

export function responseId(ctx: ResponseContext, row: ClosedInvoice): string {
  return `unknot-r${ctx.roundNo}-${row.invoiceNo}`;
}

/** The response text a file carries in cbc:Note. */
export function responseNote(ctx: ResponseContext, row: ClosedInvoice): string {
  const partial = row.remaining > 0n;
  return (
    `Invoice ${row.invoiceNo} ${partial ? "closed in part" : "closed in full"} by multilateral set-off in Unknot round ${ctx.roundNo}: ` +
    `EUR ${plainAmount(row.x)} of EUR ${plainAmount(row.before)} outstanding.` +
    (partial ? ` Remaining outstanding: EUR ${plainAmount(row.remaining)}.` : "") +
    ` Settlement transaction (Solana signature): ${ctx.signature}`
  );
}

/** One Invoice Response as XML text. The row must carry the invoice number. */
export function buildInvoiceResponse(ctx: ResponseContext, row: ClosedInvoice): string {
  if (row.invoiceNo === null) throw new Error("an Invoice Response needs the invoice number");
  const iso = new Date(ctx.settledAt * 1000).toISOString();
  const date = iso.slice(0, 10);
  const time = iso.slice(11, 19);
  const partial = row.remaining > 0n;
  const side = (tag: string, p: { vat: string; name: string }) =>
    `\t<cac:${tag}>\n` +
    `\t\t<cbc:EndpointID schemeID="${EAS_BE_VAT}">${escapeXml(endpoint(p.vat))}</cbc:EndpointID>\n` +
    `\t\t<cac:PartyLegalEntity>\n\t\t\t<cbc:RegistrationName>${escapeXml(p.name)}</cbc:RegistrationName>\n\t\t</cac:PartyLegalEntity>\n` +
    `\t</cac:${tag}>\n`;
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<ApplicationResponse xmlns="urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2"\n` +
    `\t\t\t\t\t xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"\n` +
    `\t\t\t\t\t xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">\n` +
    `\t<cbc:CustomizationID>${CUSTOMIZATION_ID}</cbc:CustomizationID>\n` +
    `\t<cbc:ProfileID>${PROFILE_ID}</cbc:ProfileID>\n` +
    `\t<cbc:ID>${escapeXml(responseId(ctx, row))}</cbc:ID>\n` +
    `\t<cbc:IssueDate>${date}</cbc:IssueDate>\n` +
    `\t<cbc:IssueTime>${time}</cbc:IssueTime>\n` +
    `\t<cbc:Note>${escapeXml(responseNote(ctx, row))}</cbc:Note>\n` +
    side("SenderParty", row.debtor) +
    side("ReceiverParty", row.seller) +
    `\t<cac:DocumentResponse>\n` +
    `\t\t<cac:Response>\n` +
    `\t\t\t<cbc:ResponseCode>PD</cbc:ResponseCode>\n` +
    `\t\t\t<cbc:EffectiveDate>${date}</cbc:EffectiveDate>\n` +
    (partial
      ? `\t\t\t<cac:Status>\n` +
        `\t\t\t\t<cbc:StatusReasonCode listID="OPStatusReason">PPD</cbc:StatusReasonCode>\n` +
        `\t\t\t\t<cbc:StatusReason>${escapeXml(`Partially paid by set-off. Remaining outstanding: EUR ${plainAmount(row.remaining)}`)}</cbc:StatusReason>\n` +
        `\t\t\t</cac:Status>\n`
      : "") +
    `\t\t</cac:Response>\n` +
    `\t\t<cac:DocumentReference>\n` +
    `\t\t\t<cbc:ID>${escapeXml(row.invoiceNo)}</cbc:ID>\n` +
    `\t\t\t<cbc:DocumentTypeCode>380</cbc:DocumentTypeCode>\n` +
    `\t\t</cac:DocumentReference>\n` +
    `\t</cac:DocumentResponse>\n` +
    `</ApplicationResponse>\n`
  );
}

export interface ResponseFile {
  /** Path inside the member's zip. */
  path: string;
  xml: string;
}

const safeName = (s: string): string => s.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "_");

/**
 * The files of a member's zip: `as-debtor/` holds the responses the member would send (it owes the invoice),
 * `as-seller/` those it would receive. Invoices whose number this browser does not know are returned in
 * `missing` instead: a response must name the invoice it answers, and the number is not on chain.
 */
export function responseFiles(ctx: ResponseContext, rows: readonly ClosedInvoice[]): { files: ResponseFile[]; missing: ClosedInvoice[] } {
  const files: ResponseFile[] = [];
  const missing: ClosedInvoice[] = [];
  const used = new Set<string>();
  for (const row of rows) {
    if (row.invoiceNo === null) {
      missing.push(row);
      continue;
    }
    const stem = `${row.role === "debtor" ? "as-debtor" : "as-seller"}/${safeName(row.invoiceNo)}`;
    let path = `${stem}.xml`;
    for (let n = 2; used.has(path); n++) path = `${stem}-${n}.xml`;
    used.add(path);
    files.push({ path, xml: buildInvoiceResponse(ctx, row) });
  }
  return { files, missing };
}
