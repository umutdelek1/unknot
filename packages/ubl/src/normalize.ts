// The single source for every identifier the program, the app and the tests derive
// from an invoice (docs/SPEC.md "Normalizasyon", plan S9). Nothing else may hash or
// normalize these values.
//
//   vat_hash = sha256(normalizeVat(vat))
//   inv_key  = sha256(normalizeInvoiceNo(no) ‖ 0x00 ‖ year)
//   ubl_hash = sha256(raw XML bytes)
//
// `year` is the year of cbc:IssueDate, written as its ASCII decimal digits with no
// padding for four-digit years ("2026" = 0x32 0x30 0x32 0x36).

import { sha256 } from "@noble/hashes/sha2.js";

const encoder = new TextEncoder();

/** "BE 0123.456.789" → "BE0123456789": upper case, everything but A–Z and 0–9 removed. */
export function normalizeVat(vat: string): string {
  const out = vat.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (out.length === 0) throw new RangeError("VAT number is empty after normalization");
  return out;
}

/** Upper case, leading and trailing whitespace removed. Inner characters are kept. */
export function normalizeInvoiceNo(invoiceNo: string): string {
  const out = invoiceNo.toUpperCase().trim();
  if (out.length === 0) throw new RangeError("invoice number is empty after normalization");
  return out;
}

/** sha256(normalizeVat(vat)). Accepts raw or already normalized input. */
export function vatHash(vat: string): Uint8Array {
  return sha256(encoder.encode(normalizeVat(vat)));
}

/** sha256(normalizeInvoiceNo(no) ‖ 0x00 ‖ year). `year` is the IssueDate year. */
export function invKey(invoiceNo: string, year: number): Uint8Array {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new RangeError(`year must be a four-digit integer, got ${year}`);
  }
  const no = encoder.encode(normalizeInvoiceNo(invoiceNo));
  const yr = encoder.encode(String(year));
  const buf = new Uint8Array(no.length + 1 + yr.length);
  buf.set(no, 0);
  // buf[no.length] stays 0x00
  buf.set(yr, no.length + 1);
  return sha256(buf);
}

/** sha256 of the raw document bytes, exactly as the seller uploaded them. */
export function ublHash(rawXml: Uint8Array): Uint8Array {
  return sha256(rawXml);
}

export function toHex(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += b.toString(16).padStart(2, "0");
  return s;
}
