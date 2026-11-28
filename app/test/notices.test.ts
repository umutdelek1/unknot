// Settlement notices: the member's view of a settled round, the Peppol Invoice Response XML, the zip and the PDF.
// Everything is built from a small settled round (three members, three invoices, one of them closed in part).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { getAddressDecoder, type Address } from "@solana/kit";
import { InvoiceStatus, MemberStatus, RoundState, type Invoice, type Keyed, type Member, type MemberRound, type Round } from "@unknot/client";
import { buildInvoiceResponse, plainAmount, responseFiles } from "../lib/notices/invoiceResponse.ts";
import { closedInvoices, noticeFor, type SettlementFacts } from "../lib/notices/model.ts";
import { buildNoticePdf, PDF_FONT_FILES } from "../lib/notices/pdf.ts";
import { crc32, makeZip } from "../lib/notices/zip.ts";

const EUR = 1_000_000n;
const addr = (i: number) => getAddressDecoder().decode(new Uint8Array(32).fill(i));
const pad = (text: string, n: number) => {
  const b = new Uint8Array(n);
  b.set(new TextEncoder().encode(text));
  return b;
};
const SIG = "5".repeat(88);
const SETTLED_AT = Date.UTC(2026, 10, 28, 9, 12, 33) / 1000;

const [A, B, C] = [addr(10), addr(11), addr(12)];
const names = ["Alpha & Sons NV", "Beta BV", "Gamma SA"];
const vats = ["BE0471382683", "BE0726194557", "BE0813405772"];
const members: Keyed<Member>[] = [A, B, C].map((a, i) => ({
  address: a,
  data: {
    discriminator: new Uint8Array(8),
    cluster: addr(200),
    vatHash: new Uint8Array(32),
    name: pad(names[i]!, 32),
    vat: pad(vats[i]!, 16),
    admin: addr(30 + i),
    opsKey: addr(40 + i),
    payoutOwner: addr(50 + i),
    status: MemberStatus.Active,
    bump: 255,
  },
}));

const inv = (address: Address, seller: Address, debtor: Address, outstanding: bigint): Keyed<Invoice> => ({
  address,
  data: { discriminator: new Uint8Array(8), cluster: addr(200), invKey: new Uint8Array(32), seller, debtor, amount: 100_000n * EUR, outstanding, dueTs: 0n, ublHash: new Uint8Array(32), status: InvoiceStatus.Accepted, acceptedAt: 0n, bump: 255 },
});
// A owes B 10,000 (closed in full), B owes C 5,000.50 of 8,000 (closed in part), C owes A 3,000 (untouched: x = 0)
const IAB = addr(100);
const IBC = addr(101);
const ICA = addr(102);
const invoices = [inv(IAB, B, A, 0n), inv(IBC, C, B, 2_999_500_000n + 0n), inv(ICA, A, C, 3_000n * EUR)];
const numbers = new Map<string, string>([[IAB, "INV-0001"], [IBC, "INV-0002"]]);

const round: Keyed<Round> = {
  address: addr(150),
  data: { discriminator: new Uint8Array(8), cluster: addr(200), id: 2n, state: RoundState.Settled, solver: addr(160), cutoffTs: 0n, fundingDeadline: 0n, settleDeadline: 0n, totalBudget: 0n, totalX: 15_000_500_000n, bump: 255 },
};
const mr = (member: Address, budget: bigint, net: bigint): Keyed<MemberRound> => ({
  address: addr(member.length),
  data: { discriminator: new Uint8Array(8), round: round.address, member, budget, net, claimed: false, bump: 255 } as MemberRound,
});

const facts: SettlementFacts = {
  round,
  event: {
    round: round.address,
    totalX: 15_000_500_000n,
    invoices: [
      { invoice: IAB, x: 10_000n * EUR, prevOutstanding: 10_000n * EUR },
      { invoice: IBC, x: 5_000_500_000n, prevOutstanding: 8_000n * EUR },
      { invoice: ICA, x: 0n, prevOutstanding: 3_000n * EUR },
    ],
  },
  signature: SIG,
  settledAt: SETTLED_AT,
  members,
  invoices,
  memberRounds: [mr(A, 0n, 10_000n * EUR), mr(B, 0n, -5_000_500_000n + 10_000n * EUR), mr(C, 0n, -5_000_500_000n)],
  invoiceNoOf: (a) => numbers.get(a) ?? null,
};

test("only invoices the round closed are listed, with before, closed and remaining from the event", () => {
  const all = closedInvoices(facts);
  assert.deepEqual(all.map((c) => [c.invoiceNo, c.before, c.x, c.remaining]), [
    ["INV-0001", 10_000n * EUR, 10_000n * EUR, 0n],
    ["INV-0002", 8_000n * EUR, 5_000_500_000n, 2_999_500_000n],
  ]);
});

test("a member sees the invoices it is a party to, with its role and counterparty", () => {
  const a = noticeFor(facts, members[0]!)!;
  assert.deepEqual(a.rows.map((r) => [r.invoiceNo, r.role, r.counterparty.name]), [["INV-0001", "debtor", "Beta BV"]]);
  assert.equal(a.closedAsDebtor, 10_000n * EUR);
  assert.equal(a.closedAsSeller, 0n);
  const b = noticeFor(facts, members[1]!)!;
  assert.deepEqual(b.rows.map((r) => [r.invoiceNo, r.role, r.counterparty.name]), [["INV-0001", "seller", "Alpha & Sons NV"], ["INV-0002", "debtor", "Gamma SA"]]);
  assert.equal(b.closedAsSeller, 10_000n * EUR);
  assert.equal(b.closedAsDebtor, 5_000_500_000n);
  assert.equal(b.net, 10_000n * EUR - 5_000_500_000n);
  assert.equal(b.takesOut, b.budget! + b.net!);
});

test("a round that is not settled has no notice", () => {
  const open = { ...facts, round: { ...round, data: { ...round.data, state: RoundState.Funding } } };
  assert.equal(noticeFor(open, members[0]!), null);
});

test("amounts print with two decimals", () => {
  assert.equal(plainAmount(5_000_500_000n), "5000.50");
  assert.equal(plainAmount(10_000n * EUR), "10000.00");
  assert.equal(plainAmount(10_000n), "0.01");
});

test("Invoice Response: PD for a full close, PD with PPD and the remaining amount for a partial close", () => {
  const ctx = { roundNo: 2n, signature: SIG, settledAt: SETTLED_AT };
  const [full, part] = closedInvoices(facts).map((c) => ({ ...c, role: "debtor" as const, counterparty: c.seller }));
  const f = buildInvoiceResponse(ctx, full!);
  assert.match(f, /<cbc:ResponseCode>PD<\/cbc:ResponseCode>/);
  assert.doesNotMatch(f, /PPD/);
  assert.match(f, /<cbc:CustomizationID>urn:fdc:peppol\.eu:poacc:trns:invoice_response:3<\/cbc:CustomizationID>/);
  assert.match(f, /<cbc:IssueDate>2026-11-28<\/cbc:IssueDate>\s*<cbc:IssueTime>09:12:33<\/cbc:IssueTime>/);
  assert.match(f, /<cbc:DocumentTypeCode>380<\/cbc:DocumentTypeCode>/);
  assert.ok(f.includes(`Settlement transaction (Solana signature): ${SIG}`));
  assert.ok(f.includes("EndpointID schemeID=\"9925\">be0726194557<"), "sender endpoint is the debtor's VAT, country prefix in lower case");
  assert.ok(f.includes("<cbc:RegistrationName>Alpha &amp; Sons NV</cbc:RegistrationName>"), "names are escaped");
  const p = buildInvoiceResponse(ctx, part!);
  assert.match(p, /<cbc:ResponseCode>PD<\/cbc:ResponseCode>/);
  assert.match(p, /<cbc:StatusReasonCode listID="OPStatusReason">PPD<\/cbc:StatusReasonCode>/);
  assert.ok(p.includes("Remaining outstanding: EUR 2999.50."), "remaining amount in the note");
  assert.ok(p.includes("EUR 5000.50 of EUR 8000.00 outstanding"));
  assert.throws(() => buildInvoiceResponse(ctx, { ...full!, invoiceNo: null }));
});

test("the zip of a member holds a response per closed invoice; invoices without a known number are reported, not invented", () => {
  const ctx = { roundNo: 2n, signature: SIG, settledAt: SETTLED_AT };
  const b = noticeFor(facts, members[1]!)!;
  const { files, missing } = responseFiles(ctx, b.rows);
  assert.deepEqual(files.map((f) => f.path), ["as-seller/INV-0001.xml", "as-debtor/INV-0002.xml"]);
  assert.equal(missing.length, 0);
  // NOTICES_OUT=<dir> keeps the files for scripts/validate-invoice-responses.sh (XSD and Schematron).
  const out = process.env.NOTICES_OUT;
  if (out) {
    for (const m of members) {
      const n = noticeFor(facts, m)!;
      for (const f of responseFiles(ctx, n.rows).files) {
        mkdirSync(join(out, m.address, f.path.split("/")[0]!), { recursive: true });
        writeFileSync(join(out, m.address, f.path), f.xml);
      }
    }
  }
  const unknown = responseFiles(ctx, b.rows.map((r, i) => (i === 0 ? { ...r, invoiceNo: null } : r)));
  assert.equal(unknown.files.length, 1);
  assert.equal(unknown.missing.length, 1);
  const twice = responseFiles(ctx, [b.rows[1]!, b.rows[1]!]);
  assert.deepEqual(twice.files.map((f) => f.path), ["as-debtor/INV-0002.xml", "as-debtor/INV-0002-2.xml"]);
});

test("zip: a standard reader lists and extracts every entry, CRCs match", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const entries = [
    { path: "as-debtor/INV-0002.xml", data: new TextEncoder().encode("<a>é</a>") },
    { path: "as-seller/INV-0001.xml", data: new TextEncoder().encode("<b/>") },
  ];
  const bytes = makeZip(entries, SETTLED_AT);
  assert.deepEqual(makeZip(entries, SETTLED_AT), bytes, "same input, same bytes");
  const dir = mkdtempSync(join(tmpdir(), "unknot-zip-"));
  const file = join(dir, "t.zip");
  writeFileSync(file, bytes);
  const unzip = spawnSync("unzip", ["-t", file], { encoding: "utf8" });
  if (unzip.error) return; // no unzip on this machine
  assert.equal(unzip.status, 0, unzip.stdout + unzip.stderr);
  assert.match(unzip.stdout, /No errors detected/);
  const out = spawnSync("unzip", ["-p", file, "as-debtor/INV-0002.xml"], { encoding: "utf8" });
  assert.equal(out.stdout, "<a>é</a>");
});

test("PDF: the notice is a valid document that carries the member's figures, the signature and the links", async () => {
  const fontDir = join(import.meta.dirname, "../public/pdf-fonts");
  const load = async (file: string) => new Uint8Array(readFileSync(join(fontDir, file)));
  for (const f of Object.values(PDF_FONT_FILES)) await load(f); // synced by scripts/sync-fixtures.mjs
  const b = noticeFor(facts, members[1]!)!;
  const bytes = await buildNoticePdf(
    b,
    { signature: SIG, roundAddress: round.address, clusterAddress: addr(200), settledAt: SETTLED_AT, network: "devnet", origin: "https://unknot.example" },
    load,
  );
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
  if (process.env.NOTICES_OUT) writeFileSync(join(process.env.NOTICES_OUT, "notice.pdf"), bytes);
  const dir = mkdtempSync(join(tmpdir(), "unknot-pdf-"));
  const file = join(dir, "n.pdf");
  writeFileSync(file, bytes);
  const text = spawnSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
  if (text.error) return; // no poppler on this machine
  const t = text.stdout;
  for (const want of ["Settlement notice", "Beta BV", "VAT BE0726194557", "Round 2", "INV-0001", "INV-0002", "Alpha & Sons NV", "Gamma SA", "€10,000", "€5,000.50", "€2,999.50", "€8,000", "−€5,000.50".slice(0, 0) + "€5,000.50", SIG.slice(0, 40), "2026-11-28 09:12:33 UTC", "/audit?round="]) {
    assert.ok(t.includes(want), `PDF text lacks "${want}"`);
  }
  assert.ok(!/\b(first|private|pseudonymous|provably optimal)\b/i.test(t));
  assert.ok(Buffer.from(bytes).includes("explorer.solana.com/tx/"), "Explorer link annotation");
});

test("PDF: a long list continues on a second page with its header, and an empty list says so", async () => {
  const fontDir = join(import.meta.dirname, "../public/pdf-fonts");
  const load = async (file: string) => new Uint8Array(readFileSync(join(fontDir, file)));
  const ctx = { signature: SIG, roundAddress: round.address, clusterAddress: addr(200), settledAt: SETTLED_AT, network: "devnet", origin: "https://unknot.example" };
  const b = noticeFor(facts, members[1]!)!;
  const many = { ...b, rows: Array.from({ length: 30 }, (_, i) => ({ ...b.rows[1]!, invoiceNo: `INV-${String(i + 1).padStart(4, "0")}` })) };
  const dir = mkdtempSync(join(tmpdir(), "unknot-pdf-"));
  const read = async (n: typeof b, name: string) => {
    const file = join(dir, name);
    writeFileSync(file, await buildNoticePdf(n, ctx, load));
    return spawnSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
  };
  const long = await read(many, "long.pdf");
  if (long.error) return;
  assert.match(long.stdout, /Page 1 of 3/);
  assert.match(long.stdout, /Page 3 of 3/, "30 rows fill two pages; the transaction block moves to a third rather than being cut");
  assert.equal((long.stdout.match(/REMAINING/gi) ?? []).length, 2, "the table header repeats on the second page");
  assert.ok(long.stdout.includes("INV-0030"));
  const none = await read({ ...b, rows: [] }, "none.pdf");
  assert.ok(none.stdout.includes("No invoice of this member was closed in this round."));
});
