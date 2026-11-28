import assert from "node:assert/strict";
import { test } from "node:test";
import { noteInvoice, readMeta } from "../lib/sandbox/meta.ts";
import { clearDemoStorage } from "../lib/sandbox/storage.ts";

test("Start over removes only demo storage and clears cached invoice notes", () => {
  const local = new Map([
    ["unknot:sandbox:v1", "keys and cluster"],
    ["unknot:sandbox:token:v1", "token"],
    ["unknot:sandbox:meta:v1", "notes"],
    ["unknot:language", "tr"],
    ["another-app", "keep"],
  ]);
  const session = new Map([
    ["unknot:welcome-knot-played", "1"],
    ["another-app", "keep"],
  ]);
  noteInvoice("cluster", "invoice", { invoiceNo: "INV-01", fileSeller: null, fileBuyer: null });
  assert.ok(readMeta("cluster"));

  clearDemoStorage(
    { setItem: (key, value) => local.set(key, value), removeItem: (key) => local.delete(key) },
    { removeItem: (key) => session.delete(key) },
  );

  assert.deepEqual([...local], [["unknot:language", "tr"], ["another-app", "keep"]]);
  assert.deepEqual([...session], [["another-app", "keep"]]);
  assert.equal(readMeta("cluster"), null);
});
