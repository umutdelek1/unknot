import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** Local checkout of OpenPEPPOL/peppol-bis-invoice-3 (scripts/cloud-setup.sh clones it). */
export const PEPPOL_REPO = process.env.UNKNOT_REFS
  ? join(process.env.UNKNOT_REFS, "peppol-bis-invoice-3")
  : join(homedir(), "unknot-refs", "peppol-bis-invoice-3");
export const PEPPOL_EXAMPLES = join(PEPPOL_REPO, "rules", "examples");
export const havePeppol = existsSync(PEPPOL_EXAMPLES);

export function readBytes(path: string): Uint8Array {
  return new Uint8Array(readFileSync(path));
}

export interface Doc {
  root?: "Invoice" | "CreditNote";
  id?: string;
  issue?: string | null;
  due?: string | null;
  currency?: string | null;
  payable?: string;
  payableCurrency?: string | null;
  sellerTax?: string | null;
  buyerTax?: string | null;
  sellerEndpoint?: [scheme: string, value: string] | null;
  buyerEndpoint?: [scheme: string, value: string] | null;
  /** CreditNote only: [no, issueDate] of cac:InvoiceDocumentReference; null = no BillingReference. */
  ref?: [no: string | null, date: string | null] | null;
}

const NS = {
  Invoice: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  CreditNote: "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2",
};

function party(tag: string, tax: string | null, ep: [string, string] | null): string {
  return `<cac:${tag}><cac:Party>${ep ? `<cbc:EndpointID schemeID="${ep[0]}">${ep[1]}</cbc:EndpointID>` : ""}${
    tax === null ? "" : `<cac:PartyTaxScheme><cbc:CompanyID>${tax}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>`
  }</cac:Party></cac:${tag}>`;
}

/** Minimal UBL document with just the fields the parser reads. */
export function doc(o: Doc = {}): string {
  const root = o.root ?? "Invoice";
  const cur = o.currency === undefined ? "EUR" : o.currency;
  const pc = o.payableCurrency === undefined ? "EUR" : o.payableCurrency;
  const issue = o.issue === undefined ? "2026-10-03" : o.issue;
  const due = o.due === undefined ? "2026-11-02" : o.due;
  const sellerTax = o.sellerTax === undefined ? "BE 0123.456.789" : o.sellerTax;
  const buyerTax = o.buyerTax === undefined ? "BE0987654321" : o.buyerTax;
  const ref = o.ref === undefined ? (root === "CreditNote" ? ["INV-1", "2026-09-01"] : null) : o.ref;
  return `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="${NS[root]}" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>${o.id ?? " inv-2026-0001 "}</cbc:ID>
  ${issue === null ? "" : `<cbc:IssueDate>${issue}</cbc:IssueDate>`}
  ${root === "Invoice" && due !== null ? `<cbc:DueDate>${due}</cbc:DueDate>` : ""}
  ${cur === null ? "" : `<cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>`}
  ${
    ref === null
      ? ""
      : `<cac:BillingReference><cac:InvoiceDocumentReference>${ref[0] === null ? "" : `<cbc:ID>${ref[0]}</cbc:ID>`}${ref[1] === null ? "" : `<cbc:IssueDate>${ref[1]}</cbc:IssueDate>`}</cac:InvoiceDocumentReference></cac:BillingReference>`
  }
  ${party("AccountingSupplierParty", sellerTax, o.sellerEndpoint ?? null)}
  ${party("AccountingCustomerParty", buyerTax, o.buyerEndpoint ?? null)}
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">1.00</cbc:LineExtensionAmount>
    <cbc:PayableAmount${pc === null ? "" : ` currencyID="${pc}"`}>${o.payable ?? "1656.25"}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
</${root}>
`;
}
