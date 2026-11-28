// Generates the 10 demo invoices from reference-models/demo_expected.json as Peppol
// BIS Billing 3 UBL Invoice files in packages/ubl/fixtures/demo/, plus manifest.json.
//
//   node scripts/gen-ubl-fixtures.ts [--today YYYY-MM-DD] [--scale 1/1000]
//
// --scale N/D (or a plain integer divisor D) multiplies every amount by N/D; each result must stay a whole
// number of cents. Scaled output goes to packages/ubl/fixtures/demo-scale-N-D/ so the full-size set stays untouched.
//
// Output is a pure function of demo_expected.json and --today (default: today, UTC), so
// the demo day can be reproduced. DueDate = today − days_overdue; IssueDate = DueDate − 30.
// All companies, addresses, VAT numbers and bank accounts are invented. VAT numbers are
// Belgian-format with valid mod-97 check digits; they are not checked against any register.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseUbl, toHex } from "../packages/ubl/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// --- arguments -------------------------------------------------------------------------

function parseScale(v: string): { num: bigint; den: bigint } {
  const m = /^(?:(\d+)\/)?(\d+)$/.exec(v);
  if (!m || BigInt(m[2]!) === 0n || (m[1] !== undefined && BigInt(m[1]) === 0n)) throw new Error(`--scale must be N/D or D, got "${v}"`);
  return m[1] === undefined ? { num: 1n, den: BigInt(m[2]!) } : { num: BigInt(m[1]), den: BigInt(m[2]!) };
}

function parseArgs(argv: string[]): { today: string; scale: { num: bigint; den: bigint } } {
  let today = new Date().toISOString().slice(0, 10);
  let scale = { num: 1n, den: 1n };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--today") today = argv[++i] ?? "";
    else if (a.startsWith("--today=")) today = a.slice("--today=".length);
    else if (a === "--scale") scale = parseScale(argv[++i] ?? "");
    else if (a.startsWith("--scale=")) scale = parseScale(a.slice("--scale=".length));
    else throw new Error(`unknown argument ${a}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || Number.isNaN(Date.parse(`${today}T00:00:00Z`))) {
    throw new Error(`--today must be YYYY-MM-DD, got "${today}"`);
  }
  if (new Date(Date.parse(`${today}T00:00:00Z`)).toISOString().slice(0, 10) !== today) {
    throw new Error(`--today ${today} is not a calendar date`);
  }
  return { today, scale };
}

function addDays(date: string, days: number): string {
  const d = new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

// --- fictional companies -----------------------------------------------------------------

interface Company {
  id: string;
  name: string;
  abbr: string;
  street: string;
  city: string;
  postal: string;
  /** First 8 digits of the 10-digit Belgian enterprise number; two check digits are added. */
  enterpriseBase: number;
  /** First 10 digits of the 12-digit BBAN; two check digits are added. */
  accountBase: number;
  goods: [string, string];
}

const COMPANIES: Company[] = [
  { id: "M", name: "Kantelberg Machinebouw NV", abbr: "KMB", street: "Demostraat 1", city: "Gent", postal: "9000", enterpriseBase: 4713826, accountBase: 9990000101, goods: ["Machined assemblies", "Assembly labour"] },
  { id: "S1", name: "Ravelstein Staal BV", abbr: "RST", street: "Demostraat 2", city: "Antwerpen", postal: "2000", enterpriseBase: 7261945, accountBase: 9990000202, goods: ["Steel sheet and profiles", "Cutting service"] },
  { id: "S2", name: "Oudemolen Kunststoffen NV", abbr: "OKS", street: "Demostraat 3", city: "Mechelen", postal: "2800", enterpriseBase: 8134057, accountBase: 9990000303, goods: ["Polymer granulate", "Tooling surcharge"] },
  { id: "L", name: "Lambermont Logistique SA", abbr: "LLG", street: "Rue de la Demo 4", city: "Liège", postal: "4000", enterpriseBase: 6529814, accountBase: 9990000404, goods: ["Freight transport", "Warehousing"] },
  { id: "D", name: "Zonnebeke Distributie BV", abbr: "ZDB", street: "Demolaan 5", city: "Kortrijk", postal: "8500", enterpriseBase: 9417263, accountBase: 9990000505, goods: ["Wholesale goods", "Handling fee"] },
];

/** Belgian enterprise number: 8-digit base + (97 − base mod 97), 97 when the remainder is 0. */
function beEnterpriseNumber(base: number): string {
  const b = String(base).padStart(8, "0");
  const check = 97 - (Number(b) % 97);
  return b + String(check).padStart(2, "0");
}

function beVat(base: number): string {
  return `BE${beEnterpriseNumber(base)}`;
}

/** IBAN BE: BBAN = 10-digit base + (base mod 97, 97 when 0); IBAN check = 98 − (BBAN‖BE00 mod 97). */
function beIban(accountBase: number): string {
  const b = String(accountBase).padStart(10, "0");
  const bbCheck = Number(b) % 97 === 0 ? 97 : Number(b) % 97;
  const bban = b + String(bbCheck).padStart(2, "0");
  const numeric = `${bban}111400`; // B=11, E=14, then "00"
  let rem = 0;
  for (const ch of numeric) rem = (rem * 10 + Number(ch)) % 97;
  return `BE${String(98 - rem).padStart(2, "0")}${bban}`;
}

/** ISO 7064 mod 97-10 on the enterprise number, as used for Belgian VAT numbers. */
function beVatIsValid(vat: string): boolean {
  const m = /^BE([01]\d{7})(\d{2})$/.exec(vat);
  if (!m) return false;
  return 97 - (Number(m[1]) % 97) === Number(m[2]);
}

// --- money -------------------------------------------------------------------------------

const cents = (n: bigint): string => `${n / 100n}.${String(n % 100n).padStart(2, "0")}`;
/** Half-up rounding of net × rate / 100 at cent precision (EN 16931 BR-CO-17 tolerance is 0). */
const vatOf = (net: bigint, ratePct: bigint): bigint => (net * ratePct + 50n) / 100n;

interface Bucket {
  rate: bigint; // percent
  net: bigint; // cents
  vat: bigint; // cents
}

/**
 * Splits a payable gross (cents) into one 21 % bucket, or, if that gross cannot be hit
 * exactly with one rounded VAT amount, a 21 % bucket plus a 6 % bucket. Deterministic.
 */
function buckets(gross: bigint): Bucket[] {
  const one = (rate: bigint, target: bigint): bigint | null => {
    const guess = (target * 100n) / (100n + rate);
    for (let n = guess - 3n; n <= guess + 3n; n++) {
      if (n > 0n && n + vatOf(n, rate) === target) return n;
    }
    return null;
  };
  const n21 = one(21n, gross);
  if (n21 !== null) return [{ rate: 21n, net: n21, vat: vatOf(n21, 21n) }];
  // Full-size invoices keep the original search window; small (scaled) ones search from 0.50 EUR upwards.
  const lo = gross > 200_000n ? 10_000n : 50n;
  const hi = gross < 100_000n ? gross : 100_000n;
  for (let n6 = lo; n6 < hi; n6++) {
    const g6 = n6 + vatOf(n6, 6n);
    const rest = one(21n, gross - g6);
    if (rest !== null) {
      return [
        { rate: 21n, net: rest, vat: vatOf(rest, 21n) },
        { rate: 6n, net: n6, vat: vatOf(n6, 6n) },
      ];
    }
  }
  throw new Error(`cannot split ${gross} cents into VAT buckets`);
}

// --- XML ---------------------------------------------------------------------------------

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function party(c: Company, vat: string): string {
  return `    <cac:Party>
      <cbc:EndpointID schemeID="9925">${vat}</cbc:EndpointID>
      <cac:PartyName>
        <cbc:Name>${esc(c.name)}</cbc:Name>
      </cac:PartyName>
      <cac:PostalAddress>
        <cbc:StreetName>${esc(c.street)}</cbc:StreetName>
        <cbc:CityName>${esc(c.city)}</cbc:CityName>
        <cbc:PostalZone>${c.postal}</cbc:PostalZone>
        <cac:Country>
          <cbc:IdentificationCode>BE</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${vat}</cbc:CompanyID>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${esc(c.name)}</cbc:RegistrationName>
        <cbc:CompanyID schemeID="0208">${vat.slice(2)}</cbc:CompanyID>
      </cac:PartyLegalEntity>
    </cac:Party>`;
}

interface InvoiceInput {
  no: string;
  issueDate: string;
  dueDate: string;
  seller: Company;
  buyer: Company;
  grossCents: bigint;
}

function buildInvoice(i: InvoiceInput): string {
  const bs = buckets(i.grossCents);
  const net = bs.reduce((a, b) => a + b.net, 0n);
  const vat = bs.reduce((a, b) => a + b.vat, 0n);
  if (net + vat !== i.grossCents) throw new Error(`${i.no}: VAT split does not add up`);

  // One line per bucket; the 21 % bucket is split in two lines (goods / service) for realism.
  const lines: { net: bigint; rate: bigint; name: string }[] = [];
  for (const b of bs) {
    if (b.rate === 21n) {
      const first = (b.net * 7n) / 10n;
      lines.push({ net: first, rate: 21n, name: i.seller.goods[0] });
      lines.push({ net: b.net - first, rate: 21n, name: i.seller.goods[1] });
    } else {
      lines.push({ net: b.net, rate: b.rate, name: `${i.seller.goods[0]} (reduced rate)` });
    }
  }

  const sellerVat = beVat(i.seller.enterpriseBase);
  const buyerVat = beVat(i.buyer.enterpriseBase);
  const note = "FICTIONAL DEMO DATA - not a real invoice, no real company";

  const lineXml = lines
    .map(
      (l, idx) => `  <cac:InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">${cents(l.net)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${esc(l.name)}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${l.rate}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="EUR">${cents(l.net)}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`,
    )
    .join("\n");

  const subtotals = bs
    .map(
      (b) => `    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">${cents(b.net)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">${cents(b.vat)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${b.rate}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>`,
    )
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- FICTIONAL DEMO DATA. Invented companies, addresses, VAT numbers and bank accounts. Generated by scripts/gen-ubl-fixtures.ts. -->
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>${esc(i.no)}</cbc:ID>
  <cbc:IssueDate>${i.issueDate}</cbc:IssueDate>
  <cbc:DueDate>${i.dueDate}</cbc:DueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:Note>${note}</cbc:Note>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>${esc(i.buyer.abbr)}-DEMO</cbc:BuyerReference>
  <cac:AccountingSupplierParty>
${party(i.seller, sellerVat)}
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
${party(i.buyer, buyerVat)}
  </cac:AccountingCustomerParty>
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode name="Credit transfer">30</cbc:PaymentMeansCode>
    <cbc:PaymentID>${esc(i.no)}</cbc:PaymentID>
    <cac:PayeeFinancialAccount>
      <cbc:ID>${beIban(i.seller.accountBase)}</cbc:ID>
      <cbc:Name>${esc(i.seller.name)}</cbc:Name>
    </cac:PayeeFinancialAccount>
  </cac:PaymentMeans>
  <cac:PaymentTerms>
    <cbc:Note>Payment within 30 days</cbc:Note>
  </cac:PaymentTerms>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">${cents(vat)}</cbc:TaxAmount>
${subtotals}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">${cents(net)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">${cents(net)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">${cents(i.grossCents)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">${cents(i.grossCents)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${lineXml}
</Invoice>
`;
}

// --- main --------------------------------------------------------------------------------

const { today, scale } = parseArgs(process.argv.slice(2));
const scaled = scale.num !== 1n || scale.den !== 1n;
const outDir = join(root, scaled ? `packages/ubl/fixtures/demo-scale-${scale.num}-${scale.den}` : "packages/ubl/fixtures/demo");
const demo = JSON.parse(readFileSync(join(root, "reference-models/demo_expected.json"), "utf8")) as {
  invoices: { id: number; debtor: string; creditor: string; amount_eur: number; days_overdue: number }[];
};
const byId = new Map(COMPANIES.map((c) => [c.id, c]));

mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) {
  if (f.endsWith(".xml") || f === "manifest.json") rmSync(join(outDir, f));
}

const manifest = {
  _note: "FICTIONAL DEMO DATA. Generated by scripts/gen-ubl-fixtures.ts; do not edit.",
  today,
  ...(scaled ? { scale: `${scale.num}/${scale.den}` } : {}),
  companies: COMPANIES.map((c) => ({
    id: c.id,
    name: c.name,
    vat: beVat(c.enterpriseBase),
    iban: beIban(c.accountBase),
  })),
  invoices: [] as unknown[],
};

for (const inv of demo.invoices) {
  const seller = byId.get(inv.creditor);
  const buyer = byId.get(inv.debtor);
  if (!seller || !buyer) throw new Error(`unknown member in invoice ${inv.id}`);
  const dueDate = addDays(today, -inv.days_overdue);
  const issueDate = addDays(dueDate, -30);
  const no = `${seller.abbr}-${issueDate.slice(0, 4)}-${String(1000 + inv.id).padStart(4, "0")}`;
  const centsTimesScale = BigInt(inv.amount_eur) * 100n * scale.num;
  if (centsTimesScale % scale.den !== 0n) throw new Error(`invoice ${inv.id}: ${inv.amount_eur} EUR at scale ${scale.num}/${scale.den} is not a whole number of cents`);
  const grossCents = centsTimesScale / scale.den;
  const tokenUnits = grossCents * 10_000n; // 6 decimals
  const xml = buildInvoice({ no, issueDate, dueDate, seller, buyer, grossCents });
  const file = `inv-${String(inv.id).padStart(2, "0")}-${seller.id}-to-${buyer.id}.xml`;
  const bytes = new TextEncoder().encode(xml);
  writeFileSync(join(outDir, file), bytes);

  // Self-check: what we wrote must parse back to the demo data.
  const p = parseUbl(bytes);
  if (p.kind !== "invoice") throw new Error(`${file}: parsed as ${p.kind}`);
  if (p.amount !== tokenUnits) throw new Error(`${file}: amount mismatch`);
  if (p.sellerVat !== beVat(seller.enterpriseBase) || p.buyerVat !== beVat(buyer.enterpriseBase)) {
    throw new Error(`${file}: party mismatch`);
  }
  if (!beVatIsValid(p.sellerVat) || !beVatIsValid(p.buyerVat)) throw new Error(`${file}: bad mod-97`);
  if (p.dueDate !== dueDate) throw new Error(`${file}: due date mismatch`);

  manifest.invoices.push({
    id: inv.id,
    file,
    invoiceNo: p.invoiceNo,
    issueDate,
    dueDate,
    dueTs: p.dueTs.toString(),
    daysOverdue: inv.days_overdue,
    seller: seller.id,
    buyer: buyer.id,
    amountEur: Number(grossCents) / 100,
    ...(scaled ? { amountUnits: tokenUnits.toString() } : {}),
    invKey: toHex(p.invKey),
    ublHash: toHex(p.ublHash),
  });
  console.log(`${file}  ${p.invoiceNo}  EUR ${cents(grossCents)}  due ${dueDate}`);
}

writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${demo.invoices.length} invoices + manifest.json to ${outDir} (today = ${today})`);
