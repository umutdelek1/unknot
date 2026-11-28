// The demo companies and the 10 demo invoices, fetched as files (public/demo-ubl, copied from
// packages/ubl/fixtures/demo). The browser parses every XML itself with @unknot/ubl: amounts, due dates,
// numbers and parties come from the files, and then from chain, never from this module.

import { freeTextNames, parseUbl, type ParsedInvoice } from "@unknot/ubl";
import type { Invoice, Keyed, SandboxRole } from "@unknot/client";
import { hex } from "./derive.ts";

export interface DemoCompany {
  id: SandboxRole;
  name: string;
  vat: string;
}

export interface DemoInvoice {
  file: string;
  bytes: Uint8Array;
  parsed: ParsedInvoice;
  names: { seller: string | null; buyer: string | null };
}

export interface DemoData {
  companies: DemoCompany[];
  invoices: DemoInvoice[];
}

export const DEMO_UBL_BASE = "/demo-ubl";
const BASE = DEMO_UBL_BASE;

/**
 * "Create new cluster" registers every demo invoice but the last; the last one (D → L) is left for the visitor to
 * upload as a Peppol BIS 3 UBL file and for its debtor to accept on screen (SPEC "Fatura yükleme", demo scene 3).
 * Once it is accepted and eligible the cluster holds the reference's ten invoices again (€199,000).
 */
export function splitDemo(demo: DemoData): { setup: DemoInvoice[]; upload: DemoInvoice } {
  const upload = demo.invoices[demo.invoices.length - 1];
  if (!upload) throw new Error("the demo has no invoices");
  return { setup: demo.invoices.slice(0, -1), upload };
}

/** The demo invoice left for upload, while no invoice with its key is on chain yet; else null. */
export function uploadSuggestion(demo: DemoData, invoices: readonly Keyed<Invoice>[]): DemoInvoice | null {
  const { upload } = splitDemo(demo);
  const key = hex(upload.parsed.invKey);
  return invoices.some((i) => hex(i.data.invKey) === key) ? null : upload;
}

async function fetchOk(path: string): Promise<Response> {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status}).`);
  return res;
}

export async function loadDemoData(): Promise<DemoData> {
  const manifest = (await (await fetchOk(`${BASE}/manifest.json`)).json()) as {
    companies: { id: SandboxRole; name: string; vat: string }[];
    invoices: { file: string }[];
  };
  const invoices = await Promise.all(
    manifest.invoices.map(async ({ file }): Promise<DemoInvoice> => {
      const bytes = new Uint8Array(await (await fetchOk(`${BASE}/${file}`)).arrayBuffer());
      const parsed = parseUbl(bytes);
      if (parsed.kind !== "invoice") throw new Error(`${file} is not an invoice`);
      return { file, bytes, parsed, names: freeTextNames(bytes) };
    }),
  );
  return { companies: manifest.companies.map(({ id, name, vat }) => ({ id, name, vat })), invoices };
}

/** How many companies and invoices the demo has (setup registers all but the last invoice): counted from the manifest, never typed in. */
export async function loadDemoCounts(): Promise<{ companies: number; invoices: number }> {
  const manifest = (await (await fetchOk(`${BASE}/manifest.json`)).json()) as { companies: unknown[]; invoices: unknown[] };
  return { companies: manifest.companies.length, invoices: manifest.invoices.length };
}
