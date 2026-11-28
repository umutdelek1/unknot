// The demo companies and the 10 demo invoices, fetched as files (public/demo-ubl, copied from
// packages/ubl/fixtures/demo). The browser parses every XML itself with @unknot/ubl: amounts, due dates,
// numbers and parties come from the files, and then from chain, never from this module.

import { freeTextNames, parseUbl, type ParsedInvoice } from "@unknot/ubl";
import type { SandboxRole } from "@unknot/client";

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

const BASE = "/demo-ubl";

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

/** How many companies and invoices "Create new cluster" will register: counted from the manifest, never typed in. */
export async function loadDemoCounts(): Promise<{ companies: number; invoices: number }> {
  const manifest = (await (await fetchOk(`${BASE}/manifest.json`)).json()) as { companies: unknown[]; invoices: unknown[] };
  return { companies: manifest.companies.length, invoices: manifest.invoices.length };
}
