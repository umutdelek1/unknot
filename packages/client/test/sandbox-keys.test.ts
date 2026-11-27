import assert from "node:assert/strict";
import { test } from "node:test";
import type { Address } from "@solana/kit";
import {
  loadOrCreateSandbox,
  readSandbox,
  resetSandbox,
  sandboxSigners,
  SANDBOX_ROLES,
  setSandboxCluster,
  STORAGE_KEY,
  type KeyValueStorage,
} from "../src/sandbox-keys.ts";

function memoryStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const throwing: KeyValueStorage = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};

test("creates, stores and reloads the same keys for all five companies", async () => {
  const storage = memoryStorage();
  const first = loadOrCreateSandbox(storage);
  assert.ok(storage.map.has(STORAGE_KEY));
  assert.equal(first.cluster, null);
  const again = loadOrCreateSandbox(storage);
  assert.deepEqual(again, first);

  const a = await sandboxSigners(first);
  const b = await sandboxSigners(again);
  const addresses = new Set<string>();
  for (const role of SANDBOX_ROLES) {
    assert.equal(a[role].admin.address, b[role].admin.address);
    assert.equal(a[role].ops.address, b[role].ops.address);
    addresses.add(a[role].admin.address).add(a[role].ops.address);
  }
  assert.equal(addresses.size, 10, "every key is distinct");
});

test("keys sign and stay extractable", async () => {
  const signers = await sandboxSigners(loadOrCreateSandbox(memoryStorage()));
  const ops = signers.M.ops;
  assert.equal(ops.keyPair.privateKey.extractable, true);
  const [sigs] = await ops.signMessages([{ content: new Uint8Array([1, 2, 3]), signatures: {} }]);
  assert.equal(sigs?.[ops.address]?.length, 64);
});

test("cluster address is kept; reset gives new keys", () => {
  const storage = memoryStorage();
  const s = loadOrCreateSandbox(storage);
  const cluster = "EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k" as Address;
  setSandboxCluster(s, cluster, storage);
  assert.equal(readSandbox(storage)?.cluster, cluster);
  const fresh = resetSandbox(storage);
  assert.equal(fresh.cluster, null);
  assert.notEqual(fresh.members.M.admin, s.members.M.admin);
});

test("malformed or unavailable storage falls back to a fresh in-memory sandbox", () => {
  const storage = memoryStorage();
  storage.map.set(STORAGE_KEY, "{not json");
  assert.equal(readSandbox(storage), null);
  assert.equal(loadOrCreateSandbox(storage).version, 1);

  storage.map.set(STORAGE_KEY, JSON.stringify({ version: 1, cluster: null, members: { M: { admin: "zz", ops: "zz" } } }));
  assert.equal(readSandbox(storage), null);

  assert.doesNotThrow(() => loadOrCreateSandbox(throwing));
  assert.doesNotThrow(() => resetSandbox(throwing));
  assert.doesNotThrow(() => loadOrCreateSandbox(null));
});
