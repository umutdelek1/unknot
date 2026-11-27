import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { invKey, parseAmount, parseUbl, toHex, ublHash, UblError, type UblErrorCode } from "../src/index.ts";
import { doc, enc, havePeppol, PEPPOL_EXAMPLES, readBytes } from "./helpers.ts";

function rejects(xml: string | Uint8Array, code: UblErrorCode): void {
  assert.throws(
    () => parseUbl(typeof xml === "string" ? enc(xml) : xml),
    (e: unknown) => {
      assert.ok(e instanceof UblError, `expected UblError, got ${String(e)}`);
      assert.equal(e.code, code, e.message);
      return true;
    },
  );
}

// --- the parser on synthetic documents ---------------------------------------------------

test("Invoice: fields, normalization, due_ts = DueDate 00:00:00 UTC", () => {
  const bytes = enc(doc());
  const p = parseUbl(bytes);
  assert.equal(p.kind, "invoice");
  assert.equal(p.invoiceNo, "INV-2026-0001");
  assert.equal(p.issueDate, "2026-10-03");
  assert.equal(p.year, 2026);
  assert.equal(p.amount, 1_656_250_000n);
  assert.equal(p.sellerVat, "BE0123456789");
  assert.equal(p.buyerVat, "BE0987654321");
  assert.equal(p.kind === "invoice" && p.dueTs, BigInt(Date.UTC(2026, 10, 2) / 1000));
  assert.equal(toHex(p.invKey), toHex(invKey("inv-2026-0001", 2026)));
  assert.equal(toHex(p.ublHash), toHex(ublHash(bytes)));
});

test("ubl_hash covers the raw bytes: one changed byte changes the hash", () => {
  const a = parseUbl(enc(doc()));
  const b = parseUbl(enc(doc().replace("</cbc:ID>", "</cbc:ID> ")));
  assert.notEqual(toHex(a.ublHash), toHex(b.ublHash));
});

test("UTF-8 BOM is accepted and still part of the hash", () => {
  const plain = enc(doc());
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...plain]);
  const p = parseUbl(bom);
  assert.equal(p.amount, 1_656_250_000n);
  assert.equal(toHex(p.ublHash), toHex(ublHash(bom)));
});

test("year comes from IssueDate, not DueDate", () => {
  const p = parseUbl(enc(doc({ issue: "2025-12-20", due: "2026-01-19" })));
  assert.equal(p.year, 2025);
  assert.equal(toHex(p.invKey), toHex(invKey("INV-2026-0001", 2025)));
});

test("VAT from EndpointID 9925 when PartyTaxScheme is absent; mismatch is rejected", () => {
  const p = parseUbl(enc(doc({ sellerTax: null, sellerEndpoint: ["9925", "BE 0123.456.789"] })));
  assert.equal(p.sellerVat, "BE0123456789");
  // Other endpoint schemes (e.g. GLN 0088) are not VAT numbers.
  rejects(doc({ sellerTax: null, sellerEndpoint: ["0088", "9482348239847239874"] }), "MissingField");
  rejects(doc({ sellerTax: "BE0123456789", sellerEndpoint: ["9925", "BE0999999999"] }), "MissingField");
});

test("seller and buyer VAT are required", () => {
  rejects(doc({ sellerTax: null }), "MissingField");
  rejects(doc({ buyerTax: null }), "MissingField");
});

test("Invoice: DueDate, IssueDate, ID and DocumentCurrencyCode are required", () => {
  rejects(doc({ due: null }), "MissingField");
  rejects(doc({ issue: null }), "MissingField");
  rejects(doc({ id: "  " }), "MissingField");
  rejects(doc({ currency: null }), "MissingField");
});

test("dates must be real calendar dates", () => {
  rejects(doc({ due: "2026-02-30" }), "InvalidDate");
  rejects(doc({ due: "02/11/2026" }), "InvalidDate");
  rejects(doc({ issue: "2026-13-01" }), "InvalidDate");
});

test("currency other than EUR is rejected (document and amount)", () => {
  rejects(doc({ currency: "USD" }), "CurrencyNotEur");
  rejects(doc({ payableCurrency: "GBP" }), "CurrencyNotEur");
  rejects(doc({ payableCurrency: null }), "CurrencyNotEur");
});

test("amount that is not a whole number of cents is rejected", () => {
  rejects(doc({ payable: "1656.255" }), "AmountNotCentMultiple");
  rejects(doc({ payable: "0.001" }), "AmountNotCentMultiple");
  rejects(doc({ payable: "10.0000001" }), "AmountNotCentMultiple");
});

test("amount edge cases", () => {
  rejects(doc({ payable: "0.00" }), "AmountNotPositive");
  rejects(doc({ payable: "-1656.25" }), "AmountNotPositive");
  rejects(doc({ payable: "1e3" }), "InvalidAmount");
  rejects(doc({ payable: "1,656.25" }), "InvalidAmount");
  rejects(doc({ payable: "" }), "InvalidAmount");
  rejects(doc({ payable: "18446744073709.56" }), "InvalidAmount"); // > u64::MAX units
  assert.equal(parseAmount("12"), 12_000_000n);
  assert.equal(parseAmount("0.01"), 10_000n);
  assert.equal(parseAmount("1656.250000"), 1_656_250_000n);
  assert.equal(parseAmount("1656.2500000"), 1_656_250_000n);
  assert.equal(parseAmount("18446744073709.55"), 18_446_744_073_709_550_000n); // largest valid
});

test("malformed XML is rejected", () => {
  rejects("not xml at all", "MalformedXml");
  rejects("", "MalformedXml");
  rejects(doc().slice(0, 300), "MalformedXml"); // truncated
  rejects(doc().replace("</cbc:ID>", "</cbc:Id>"), "MalformedXml"); // mismatched tag
  rejects(new Uint8Array([0x3c, 0x61, 0xff, 0xfe, 0x2f, 0x3e]), "MalformedXml"); // invalid UTF-8
});

test("DOCTYPE / entity declarations and non-UTF-8 declarations are rejected", () => {
  rejects(doc().replace("?>", '?><!DOCTYPE Invoice [<!ENTITY x "y">]>'), "MalformedXml");
  rejects(doc().replace('encoding="UTF-8"', 'encoding="ISO-8859-1"'), "MalformedXml");
});

test("other document types are rejected", () => {
  rejects('<Order xmlns="urn:oasis:names:specification:ubl:schema:xsd:Order-2"/>', "UnsupportedDocument");
  rejects("<Invoice/>", "UnsupportedDocument"); // no UBL namespace
});

test("only direct children count: a PayableAmount nested elsewhere is not picked up", () => {
  const x = doc().replace(
    "<cac:LegalMonetaryTotal>",
    '<cac:Other><cbc:PayableAmount currencyID="EUR">5.00</cbc:PayableAmount></cac:Other><cac:LegalMonetaryTotal>',
  );
  assert.equal(parseUbl(enc(x)).amount, 1_656_250_000n);
});

test("CreditNote: parsed, no DueDate needed, reference carries the referenced invoice's key", () => {
  const p = parseUbl(enc(doc({ root: "CreditNote", ref: [" inv-1 ", "2025-12-31"] })));
  assert.equal(p.kind, "creditNote");
  if (p.kind !== "creditNote") return;
  assert.equal(p.reference.invoiceNo, "INV-1");
  assert.equal(p.reference.year, 2025);
  assert.equal(toHex(p.reference.invKey), toHex(invKey("INV-1", 2025)));
  assert.equal(p.year, 2026); // own IssueDate
});

test("CreditNote without BillingReference/InvoiceDocumentReference/IssueDate is rejected (plan S9)", () => {
  rejects(doc({ root: "CreditNote", ref: null }), "CreditNoteMissingReference");
  rejects(doc({ root: "CreditNote", ref: ["INV-1", null] }), "CreditNoteMissingReference");
  rejects(doc({ root: "CreditNote", ref: [null, "2026-09-01"] }), "CreditNoteMissingReference");
});

// --- Peppol BIS 3 reference examples (~/unknot-refs, or $UNKNOT_REFS) ---------------------

const skip = havePeppol ? false : `peppol-bis-invoice-3 not found at ${PEPPOL_EXAMPLES}`;

test("Peppol examples that are EUR invoices parse", { skip }, () => {
  const ok = ["base-example.xml", "base-example_profile02.xml", "sales-order-example.xml", "Allowance-example.xml", "Vat-category-S.xml"];
  const expectAmount: Record<string, bigint> = {
    "base-example.xml": 1_656_250_000n,
    "base-example_profile02.xml": 1_656_250_000n,
    "sales-order-example.xml": 1_656_250_000n,
    "Allowance-example.xml": 6_125_000_000n,
    "Vat-category-S.xml": 8_550_000_000n,
  };
  for (const f of ok) {
    const bytes = readBytes(join(PEPPOL_EXAMPLES, f));
    const p = parseUbl(bytes);
    assert.equal(p.kind, "invoice", f);
    assert.equal(p.amount, expectAmount[f], f);
    assert.equal(p.sellerVat, "GB1232434", f);
    assert.equal(p.buyerVat, "SE4598375937", f);
    assert.equal(p.issueDate, "2017-11-13", f);
    assert.equal(p.kind === "invoice" && p.dueTs, BigInt(Date.UTC(2017, 11, 1) / 1000), f);
    assert.equal(toHex(p.ublHash), toHex(ublHash(bytes)), f);
  }
  assert.equal(parseUbl(readBytes(join(PEPPOL_EXAMPLES, "base-example.xml"))).invoiceNo, "SNIPPET1");
});

test("Peppol examples: non-EUR invoices are rejected", { skip }, () => {
  for (const f of ["vat-category-E.xml", "vat-category-O.xml", "vat-category-Z.xml"]) {
    rejects(readBytes(join(PEPPOL_EXAMPLES, f)), "CurrencyNotEur");
  }
});

test("Peppol examples: negative invoice and credit note without reference date are rejected", { skip }, () => {
  rejects(readBytes(join(PEPPOL_EXAMPLES, "base-negative-inv-correction.xml")), "AmountNotPositive");
  // The BIS credit note example references the invoice by ID only, without IssueDate.
  rejects(readBytes(join(PEPPOL_EXAMPLES, "base-creditnote-correction.xml")), "CreditNoteMissingReference");
});

test("Peppol examples: every file in rules/examples is either parsed or rejected with a UblError", { skip }, () => {
  const files = readdirSync(PEPPOL_EXAMPLES).filter((f) => f.endsWith(".xml"));
  assert.ok(files.length >= 10);
  for (const f of files) {
    try {
      parseUbl(readBytes(join(PEPPOL_EXAMPLES, f)));
    } catch (e) {
      assert.ok(e instanceof UblError, `${f}: ${String(e)}`);
    }
  }
});

test("freeTextNames reads the names the file writes, and never throws", async () => {
  const { freeTextNames } = await import("../src/index.ts");
  const { readFileSync } = await import("node:fs");
  const xml = readFileSync(new URL("../fixtures/demo/inv-00-S1-to-M.xml", import.meta.url));
  assert.deepEqual(freeTextNames(new Uint8Array(xml)), { seller: "Ravelstein Staal BV", buyer: "Kantelberg Machinebouw NV" });
  assert.deepEqual(freeTextNames(new TextEncoder().encode("not xml")), { seller: null, buyer: null });
});
