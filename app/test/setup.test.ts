// "Create new cluster" leaves one demo invoice for the visitor to upload and the debtor to accept on screen
// (spec audit 2026-11-28, item 4: SPEC "Fatura yükleme" is Must and demo scene 3 shows it).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Address } from "@solana/kit";
import { freeTextNames, parseUbl, toHex } from "@unknot/ubl";
import { InvoiceStatus, type Invoice, type Keyed } from "@unknot/client";
import { splitDemo, uploadSuggestion, type DemoData } from "../lib/sandbox/demo.ts";
import { planSteps } from "../lib/sandbox/setup.ts";

const dir = join(import.meta.dirname, "../../packages/ubl/fixtures/demo");
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as {
  companies: DemoData["companies"];
  invoices: { file: string }[];
};
const demo: DemoData = {
  companies: manifest.companies.map(({ id, name, vat }) => ({ id, name, vat })),
  invoices: manifest.invoices.map(({ file }) => {
    const bytes = new Uint8Array(readFileSync(join(dir, file)));
    const parsed = parseUbl(bytes);
    if (parsed.kind !== "invoice") throw new Error(file);
    return { file, bytes, parsed, names: freeTextNames(bytes) };
  }),
};

const onChain = (inv: DemoData["invoices"][number], status: InvoiceStatus = InvoiceStatus.Accepted): Keyed<Invoice> => ({
  address: `inv-${inv.file}` as Address,
  data: { invKey: inv.parsed.invKey, status, amount: inv.parsed.amount, outstanding: inv.parsed.amount } as unknown as Invoice,
});

test("setup registers nine demo invoices and leaves the tenth (D → L) for the visitor", () => {
  const { setup, upload } = splitDemo(demo);
  assert.equal(setup.length, 9);
  assert.equal(upload.file, "inv-09-D-to-L.xml");
  assert.ok(!setup.includes(upload));
  const steps = planSteps(demo);
  assert.equal(steps.length, 1 + 5 + 9, "cluster, five members, nine invoices");
  assert.ok(!steps.some((s) => s.label.includes(upload.parsed.invoiceNo)), "no setup step for the invoice left to upload");
});

test("the upload suggestion stays until the invoice is on chain, whatever its status", () => {
  const { setup, upload } = splitDemo(demo);
  const nine = setup.map((i) => onChain(i));
  assert.equal(uploadSuggestion(demo, nine)?.file, upload.file);
  assert.equal(uploadSuggestion(demo, [...nine, onChain(upload, InvoiceStatus.Created)]), null);
  assert.equal(uploadSuggestion(demo, [...nine, onChain(upload)]), null);
  assert.equal(toHex(upload.parsed.invKey), "c26e8f901cdef0f040a81f95bddf147c0441dac39fcc0f7cd149557d8a2b5152");
});
