import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { invKey, normalizeInvoiceNo, normalizeVat, toHex, ublHash, vatHash } from "../src/index.ts";

test("normalizeVat: upper case, spaces and punctuation removed", () => {
  assert.equal(normalizeVat("BE 0123.456.789"), "BE0123456789");
  assert.equal(normalizeVat("be0123456789"), "BE0123456789");
  assert.equal(normalizeVat(" BE-0123/456 789 "), "BE0123456789");
  assert.equal(normalizeVat("BE0123456789"), "BE0123456789");
  assert.throws(() => normalizeVat(" .- "), RangeError);
});

test("normalizeInvoiceNo: upper case, outer whitespace trimmed, inner kept", () => {
  assert.equal(normalizeInvoiceNo("  inv-2026/0001 \n"), "INV-2026/0001");
  assert.equal(normalizeInvoiceNo("inv 7"), "INV 7");
  assert.throws(() => normalizeInvoiceNo("   "), RangeError);
});

// Fixed vectors, computed independently with Python hashlib (not with this package):
//   vat_hash = sha256(utf8(normalizeVat))
//   inv_key  = sha256(utf8(normalizeInvoiceNo) ‖ 0x00 ‖ ascii(year, 4 digits))
const VAT_HEX = "e3e8c9fd71dd1eeb17f89b01891aea0784364aaa19cc2eb4e312e87c5f3a701d";
const INV_HEX = "595715ae5b81cf34c15f901abdafeebee454c6ed989ae4d73f31e97e53afffe3";
const INV_UNICODE_HEX = "66eaffa9361cd4819d1b8ff5accb0f80fe0c8e5ee5d723541de79526ff7760bf";

test("vatHash: known input → known hex", () => {
  assert.equal(toHex(vatHash("BE 0123.456.789")), VAT_HEX);
  assert.equal(toHex(vatHash("be0123456789")), VAT_HEX);
  assert.equal(vatHash("BE0123456789").length, 32);
});

test("invKey: known input → known hex (utf8 ‖ 0x00 ‖ ascii year)", () => {
  assert.equal(toHex(invKey("INV-2026-0001", 2026)), INV_HEX);
  assert.equal(toHex(invKey("  inv-2026-0001 ", 2026)), INV_HEX);
  assert.equal(toHex(invKey("école-7", 2026)), INV_UNICODE_HEX); // É is two UTF-8 bytes
  assert.notEqual(toHex(invKey("INV-2026-0001", 2025)), INV_HEX);
});

test("invKey: matches an independent construction with node:crypto", () => {
  const manual = createHash("sha256")
    .update(Buffer.concat([Buffer.from("INV-2026-0001", "utf8"), Buffer.from([0]), Buffer.from("2026", "ascii")]))
    .digest("hex");
  assert.equal(manual, INV_HEX);
});

test("invKey rejects years that are not four digits", () => {
  assert.throws(() => invKey("A", 26), RangeError);
  assert.throws(() => invKey("A", 20260), RangeError);
  assert.throws(() => invKey("A", 2026.5), RangeError);
});

test("ublHash: sha256 of the raw bytes", () => {
  assert.equal(toHex(ublHash(new TextEncoder().encode("<a/>"))), "29114363f749a0226b6988dda3ca2492a954117ab6b5f382706c20300dabc079");
});
