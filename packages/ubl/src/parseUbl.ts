// Peppol BIS Billing 3 UBL (Invoice and CreditNote) reader.
//
// Reads only what the program needs (docs/SPEC.md "Tutar biçimi", plan S8/S9):
//   - cbc:ID, cbc:IssueDate
//   - cac:LegalMonetaryTotal/cbc:PayableAmount (EUR only, whole cents, > 0)
//   - seller (AccountingSupplierParty) and buyer (AccountingCustomerParty) VAT number
//   - Invoice: cbc:DueDate (required) → due_ts = DueDate 00:00:00 UTC
//   - CreditNote: BillingReference/InvoiceDocumentReference/{ID, IssueDate} (required;
//     a CreditNote has no DueDate in UBL)
//
// The same code runs in the browser (platform DOMParser) and in Node (@xmldom/xmldom);
// the backend is picked by the "#dom" import map in package.json.

import { parseXml } from "#dom";
import { invKey, normalizeInvoiceNo, normalizeVat, ublHash, vatHash } from "./normalize.ts";

const CBC = "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2";
const CAC = "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2";
const NS_INVOICE = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
const NS_CREDIT_NOTE = "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2";

/** Peppol participant scheme "9925" = Belgian VAT number. */
const SCHEME_BE_VAT = "9925";

const U64_MAX = (1n << 64n) - 1n;
const UNITS_PER_EUR = 1_000_000n;
const UNITS_PER_CENT = 10_000n;

export type UblErrorCode =
  | "MalformedXml"
  | "UnsupportedDocument"
  | "MissingField"
  | "InvalidDate"
  | "InvalidAmount"
  | "AmountNotPositive"
  | "AmountNotCentMultiple"
  | "CurrencyNotEur"
  | "CreditNoteMissingReference";

export class UblError extends Error {
  readonly code: UblErrorCode;
  constructor(code: UblErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "UblError";
    this.code = code;
  }
}

interface ParsedCommon {
  /** Normalized document number (cbc:ID). */
  invoiceNo: string;
  /** cbc:IssueDate as written, "YYYY-MM-DD". */
  issueDate: string;
  /** Year of IssueDate; the year used in `invKey`. */
  year: number;
  /** PayableAmount in 6-decimal units; a multiple of 10_000; 0 < amount ≤ u64::MAX. */
  amount: bigint;
  /** Normalized VAT numbers. Seller = creditor, buyer = debtor. */
  sellerVat: string;
  buyerVat: string;
  sellerVatHash: Uint8Array;
  buyerVatHash: Uint8Array;
  /** sha256(invoiceNo ‖ 0x00 ‖ year) of this document. */
  invKey: Uint8Array;
  /** sha256 of the raw XML bytes. */
  ublHash: Uint8Array;
}

export interface ParsedInvoice extends ParsedCommon {
  kind: "invoice";
  /** cbc:DueDate as written. */
  dueDate: string;
  /** DueDate 00:00:00 UTC, seconds. */
  dueTs: bigint;
}

export interface ParsedCreditNote extends ParsedCommon {
  kind: "creditNote";
  /** The invoice this credit note refers to (the Invoice-side `invKey` inputs). */
  reference: {
    invoiceNo: string;
    issueDate: string;
    year: number;
    invKey: Uint8Array;
  };
}

export type ParsedUbl = ParsedInvoice | ParsedCreditNote;

/** Parses one Peppol BIS 3 UBL document given as its raw bytes. Throws {@link UblError}. */
export function parseUbl(rawXml: Uint8Array): ParsedUbl {
  const text = decode(rawXml);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) {
    throw new UblError("MalformedXml", "DOCTYPE and entity declarations are not allowed");
  }
  const enc = /^\s*<\?xml[^>]*\sencoding\s*=\s*["']([^"']+)["']/i.exec(text)?.[1];
  if (enc !== undefined && !/^utf-?8$/i.test(enc)) {
    throw new UblError("MalformedXml", `unsupported encoding "${enc}" (UTF-8 only)`);
  }

  let doc: Document;
  try {
    doc = parseXml(text);
  } catch (e) {
    throw new UblError("MalformedXml", e instanceof Error ? e.message : String(e));
  }
  const root = doc.documentElement;
  let kind: "invoice" | "creditNote";
  if (root.namespaceURI === NS_INVOICE && root.localName === "Invoice") kind = "invoice";
  else if (root.namespaceURI === NS_CREDIT_NOTE && root.localName === "CreditNote") kind = "creditNote";
  else {
    throw new UblError(
      "UnsupportedDocument",
      `root element {${root.namespaceURI ?? ""}}${root.localName} is not a UBL Invoice or CreditNote`,
    );
  }

  const idText = requiredText(root, CBC, "ID", "cbc:ID");
  const issueDate = requiredText(root, CBC, "IssueDate", "cbc:IssueDate");
  const issue = parseDate(issueDate, "cbc:IssueDate");

  // Currency comes before everything else that may be missing in a foreign-currency
  // document (e.g. cbc:DueDate), so the reported reason is the real one.
  const docCurrency = requiredText(root, CBC, "DocumentCurrencyCode", "cbc:DocumentCurrencyCode");
  if (docCurrency !== "EUR") {
    throw new UblError("CurrencyNotEur", `cbc:DocumentCurrencyCode is ${docCurrency}`);
  }
  const totals = requiredChild(root, CAC, "LegalMonetaryTotal", "cac:LegalMonetaryTotal");
  const payable = requiredChild(totals, CBC, "PayableAmount", "cac:LegalMonetaryTotal/cbc:PayableAmount");
  const payableCurrency = payable.getAttribute("currencyID");
  if (payableCurrency !== "EUR") {
    throw new UblError("CurrencyNotEur", `PayableAmount currencyID is ${payableCurrency ?? "missing"}`);
  }
  const amount = parseAmount(textOf(payable));

  const sellerVat = partyVat(root, "AccountingSupplierParty");
  const buyerVat = partyVat(root, "AccountingCustomerParty");

  const invoiceNo = normalizeInvoiceNo(idText);
  const common: ParsedCommon = {
    invoiceNo,
    issueDate,
    year: issue.year,
    amount,
    sellerVat,
    buyerVat,
    sellerVatHash: vatHash(sellerVat),
    buyerVatHash: vatHash(buyerVat),
    invKey: invKey(invoiceNo, issue.year),
    ublHash: ublHash(rawXml),
  };

  if (kind === "invoice") {
    const dueDate = requiredText(root, CBC, "DueDate", "cbc:DueDate");
    const due = parseDate(dueDate, "cbc:DueDate");
    return { kind, ...common, dueDate, dueTs: due.ts };
  }

  // CreditNote (plan S9): the referenced invoice must be fully identified.
  const ref = child(child(root, CAC, "BillingReference"), CAC, "InvoiceDocumentReference");
  const refNo = ref ? child(ref, CBC, "ID") : null;
  const refDate = ref ? child(ref, CBC, "IssueDate") : null;
  if (!ref || !refNo || !textOf(refNo) || !refDate || !textOf(refDate)) {
    throw new UblError(
      "CreditNoteMissingReference",
      "CreditNote needs cac:BillingReference/cac:InvoiceDocumentReference with cbc:ID and cbc:IssueDate",
    );
  }
  const refIssueDate = textOf(refDate);
  const refYear = parseDate(refIssueDate, "InvoiceDocumentReference/cbc:IssueDate").year;
  const refInvoiceNo = normalizeInvoiceNo(textOf(refNo));
  return {
    kind,
    ...common,
    reference: {
      invoiceNo: refInvoiceNo,
      issueDate: refIssueDate,
      year: refYear,
      invKey: invKey(refInvoiceNo, refYear),
    },
  };
}

/**
 * Party names as the file writes them: PartyLegalEntity/RegistrationName, else PartyName/Name.
 * Free text, not verified by anything: the app shows it as secondary information next to the
 * name the operator wrote on chain (Member.name). Never throws; unreadable → null.
 */
export function freeTextNames(rawXml: Uint8Array): { seller: string | null; buyer: string | null } {
  try {
    const root = parseXml(decode(rawXml)).documentElement;
    const nameOf = (role: "AccountingSupplierParty" | "AccountingCustomerParty"): string | null => {
      const party = child(child(root, CAC, role), CAC, "Party");
      const registered = child(child(party, CAC, "PartyLegalEntity"), CBC, "RegistrationName");
      const named = child(child(party, CAC, "PartyName"), CBC, "Name");
      const el = registered ?? named;
      return el ? textOf(el) || null : null;
    };
    return { seller: nameOf("AccountingSupplierParty"), buyer: nameOf("AccountingCustomerParty") };
  } catch {
    return { seller: null, buyer: null };
  }
}

/**
 * Decimal EUR string → 6-decimal units. Accepts "1656.25", "1656.250000", "12". Rejects
 * signs, exponents, separators, anything that is not a whole number of cents, zero, and
 * values above u64::MAX.
 */
export function parseAmount(s: string): bigint {
  const t = s.trim();
  if (/^-\d/.test(t)) throw new UblError("AmountNotPositive", `amount "${t}" is negative`);
  const m = /^(\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) throw new UblError("InvalidAmount", `"${t}" is not a plain decimal number`);
  const whole = m[1]!;
  const frac = m[2] ?? "";
  const kept = frac.slice(0, 6);
  if (/[^0]/.test(frac.slice(6))) {
    throw new UblError("AmountNotCentMultiple", `"${t}" has more than 6 decimals`);
  }
  const units = BigInt(whole) * UNITS_PER_EUR + BigInt(kept.padEnd(6, "0"));
  if (units === 0n) throw new UblError("AmountNotPositive", `amount "${t}" is zero`);
  if (units % UNITS_PER_CENT !== 0n) {
    throw new UblError("AmountNotCentMultiple", `"${t}" is not a whole number of cents`);
  }
  if (units > U64_MAX) throw new UblError("InvalidAmount", `"${t}" does not fit in u64`);
  return units;
}

// ---------------------------------------------------------------------------------------

function decode(raw: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  } catch {
    throw new UblError("MalformedXml", "document is not valid UTF-8");
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isNamed(el: Element, ns: string, local: string): boolean {
  return el.namespaceURI === ns && el.localName === local;
}

function child(parent: Element | null, ns: string, local: string): Element | null {
  if (!parent) return null;
  for (let n = parent.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && isNamed(n as Element, ns, local)) return n as Element;
  }
  return null;
}

function children(parent: Element, ns: string, local: string): Element[] {
  const out: Element[] = [];
  for (let n = parent.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && isNamed(n as Element, ns, local)) out.push(n as Element);
  }
  return out;
}

function textOf(el: Element): string {
  return (el.textContent ?? "").trim();
}

function requiredChild(parent: Element, ns: string, local: string, label: string): Element {
  const el = child(parent, ns, local);
  if (!el) throw new UblError("MissingField", `${label} is missing`);
  return el;
}

function requiredText(parent: Element, ns: string, local: string, label: string): string {
  const t = textOf(requiredChild(parent, ns, local, label));
  if (!t) throw new UblError("MissingField", `${label} is empty`);
  return t;
}

/** xsd:date ("2026-11-27", optional Z or ±hh:mm suffix, which is ignored). */
function parseDate(s: string, label: string): { year: number; ts: bigint } {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:Z|[+-]\d{2}:\d{2})?$/.exec(s);
  if (!m) throw new UblError("InvalidDate", `${label} "${s}" is not YYYY-MM-DD`);
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (year < 1000 || d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    throw new UblError("InvalidDate", `${label} "${s}" is not a calendar date`);
  }
  return { year, ts: BigInt(ms / 1000) };
}

/**
 * VAT number of a party: cac:PartyTaxScheme/cbc:CompanyID whose TaxScheme/ID is "VAT";
 * falls back to cbc:EndpointID only for scheme 9925 (Belgian VAT). If both are present
 * they must agree.
 */
function partyVat(root: Element, role: "AccountingSupplierParty" | "AccountingCustomerParty"): string {
  const label = `cac:${role}`;
  const party = child(requiredChild(root, CAC, role, label), CAC, "Party");
  if (!party) throw new UblError("MissingField", `${label}/cac:Party is missing`);

  let fromTax: string | null = null;
  for (const scheme of children(party, CAC, "PartyTaxScheme")) {
    const taxId = child(child(scheme, CAC, "TaxScheme"), CBC, "ID");
    const company = child(scheme, CBC, "CompanyID");
    if (taxId && company && textOf(taxId).toUpperCase() === "VAT" && textOf(company)) {
      fromTax = normalizeVatOrThrow(textOf(company), `${label} PartyTaxScheme/CompanyID`);
      break;
    }
  }
  let fromEndpoint: string | null = null;
  const endpoint = child(party, CBC, "EndpointID");
  if (endpoint && endpoint.getAttribute("schemeID") === SCHEME_BE_VAT && textOf(endpoint)) {
    fromEndpoint = normalizeVatOrThrow(textOf(endpoint), `${label} EndpointID`);
  }

  if (fromTax && fromEndpoint && fromTax !== fromEndpoint) {
    throw new UblError(
      "MissingField",
      `${label}: EndpointID (${fromEndpoint}) and PartyTaxScheme (${fromTax}) disagree`,
    );
  }
  const vat = fromTax ?? fromEndpoint;
  if (!vat) throw new UblError("MissingField", `${label}: no VAT number (PartyTaxScheme or EndpointID 9925)`);
  return vat;
}

function normalizeVatOrThrow(raw: string, label: string): string {
  try {
    return normalizeVat(raw);
  } catch {
    throw new UblError("MissingField", `${label} is empty`);
  }
}
