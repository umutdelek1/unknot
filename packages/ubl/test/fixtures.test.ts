import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { invKey, parseUbl, toHex, ublHash, vatHash } from "../src/index.ts";
import { readBytes } from "./helpers.ts";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "..", "fixtures", "demo");
const demo = JSON.parse(readFileSync(join(here, "..", "..", "..", "reference-models", "demo_expected.json"), "utf8")) as {
  invoices: { id: number; debtor: string; creditor: string; amount_eur: number; days_overdue: number }[];
};
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as {
  today: string;
  companies: { id: string; name: string; vat: string; iban: string }[];
  invoices: { id: number; file: string; invoiceNo: string; dueTs: string; invKey: string; ublHash: string; seller: string; buyer: string }[];
};
const vatOf = (id: string): string => manifest.companies.find((c) => c.id === id)!.vat;

/** Belgian VAT number check: 97 − (first 8 digits mod 97) == last two digits. */
function mod97Ok(vat: string): boolean {
  const m = /^BE([01]\d{7})(\d{2})$/.exec(vat);
  return !!m && 97 - (Number(m[1]) % 97) === Number(m[2]);
}

test("10 demo files exist, one per demo invoice", () => {
  const files = readdirSync(dir).filter((f) => f.endsWith(".xml"));
  assert.equal(files.length, 10);
  assert.equal(manifest.invoices.length, demo.invoices.length);
});

test("company VAT numbers are Belgian-format with valid mod-97 check digits and are distinct", () => {
  assert.equal(manifest.companies.length, 5);
  for (const c of manifest.companies) assert.ok(mod97Ok(c.vat), `${c.id} ${c.vat}`);
  assert.equal(new Set(manifest.companies.map((c) => c.vat)).size, 5);
});

for (const inv of demo.invoices) {
  test(`demo invoice ${inv.id}: ${inv.creditor} → ${inv.debtor} matches demo_expected.json`, () => {
    const m = manifest.invoices.find((x) => x.id === inv.id)!;
    const bytes = readBytes(join(dir, m.file));
    const p = parseUbl(bytes);
    assert.equal(p.kind, "invoice");
    // Amount, creditor (seller) and debtor (buyer).
    assert.equal(p.amount, BigInt(inv.amount_eur) * 1_000_000n);
    assert.equal(p.sellerVat, vatOf(inv.creditor));
    assert.equal(p.buyerVat, vatOf(inv.debtor));
    assert.equal(toHex(p.sellerVatHash), toHex(vatHash(vatOf(inv.creditor))));
    // Due date is days_overdue before the reference day.
    const today = Date.parse(`${manifest.today}T00:00:00Z`) / 1000;
    assert.equal(p.kind === "invoice" && p.dueTs, BigInt(today - inv.days_overdue * 86400));
    assert.equal(m.dueTs, String(today - inv.days_overdue * 86400));
    // Hashes recorded in the manifest are the ones the parser computes.
    assert.equal(toHex(p.ublHash), m.ublHash);
    assert.equal(toHex(ublHash(bytes)), m.ublHash);
    assert.equal(toHex(p.invKey), m.invKey);
    assert.equal(toHex(invKey(p.invoiceNo, p.year)), m.invKey);
    // Fictional marking.
    const text = new TextDecoder().decode(bytes);
    assert.match(text, /FICTIONAL DEMO DATA/);
    assert.match(text, /<cbc:Note>FICTIONAL DEMO DATA/);
  });
}

test("inv_keys are unique across the 10 demo invoices", () => {
  assert.equal(new Set(manifest.invoices.map((i) => i.invKey)).size, 10);
});
