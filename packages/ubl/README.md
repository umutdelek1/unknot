# @unknot/ubl

Peppol BIS Billing 3 UBL (Invoice and CreditNote) reader and the shared identifier helpers.
Program tests and the app must use `src/normalize.ts` for every hash below; nothing else may
derive them.

| Value | Definition |
| --- | --- |
| `normalizeVat` | upper case; everything except `A–Z0–9` removed (`BE 0123.456.789` → `BE0123456789`) |
| `normalizeInvoiceNo` | upper case; leading and trailing whitespace removed |
| `vatHash` | `sha256(utf8(normalizeVat(vat)))` |
| `invKey` | `sha256(utf8(normalizeInvoiceNo(no)) ‖ 0x00 ‖ ascii(year))`, year = `cbc:IssueDate` year as four ASCII digits (`"2026"`) |
| `ublHash` | `sha256(raw XML bytes)` |

`parseUbl(bytes)` reads only `cbc:ID`, `cbc:IssueDate`, `cac:LegalMonetaryTotal/cbc:PayableAmount`,
the seller and buyer VAT number (`PartyTaxScheme/CompanyID`, or `EndpointID` with scheme 9925) and,
for an Invoice, `cbc:DueDate` (`dueTs` = 00:00:00 UTC). It rejects any currency other than EUR,
amounts that are not a whole number of cents, zero or negative amounts, and a CreditNote without
`BillingReference/InvoiceDocumentReference/{ID, IssueDate}`. Amounts are `bigint` with 6 decimals.

The same code runs in browsers (platform `DOMParser`) and in Node (`@xmldom/xmldom`); the backend
is chosen by the `#dom` import map in `package.json`.

`fixtures/demo/` holds the 10 demo invoices (fictional Belgian companies, marked
"FICTIONAL DEMO DATA"). All 10 pass the UBL 2.1 Invoice schema, the CEN EN 16931 UBL rules and the
Peppol BIS Billing 3 rules (OpenPeppol Schematron 2026.11 from phive-rules-peppol 4.7.3) with no error
and no warning (checked 2026-11-28):

```bash
scripts/validate-invoice-responses.sh setup
scripts/validate-invoice-responses.sh packages/ubl/fixtures/demo
``` Regenerate for a demo day with
`node scripts/gen-ubl-fixtures.ts --today YYYY-MM-DD`.
