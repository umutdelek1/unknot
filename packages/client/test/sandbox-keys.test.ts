// Browser keys (plan 6b): seeds survive a reload, rebuild the same signers,
// stay extractable, and a missing, blocked or broken storage never breaks the page.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  loadOrCreateSandbox,
  newSandboxState,
  readSandbox,
  resetSandbox,
  sandboxSigners,
  SANDBOX_ROLES,
  setSandboxCluster,
  signerFromSeed,
  STORAGE_KEY,
  writeSandbox,
  type KeyValueStorage,
} from "../src/index.ts";
import type { Address } from "@solana/kit";

function memoryStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const CLUSTER = "EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k" as Address;

test("a new sandbox has distinct 32-byte seeds for every member's admin and ops key", () => {
  const s = newSandboxState();
  assert.deepEqual(Object.keys(s.members), [...SANDBOX_ROLES]);
  assert.equal(s.cluster, null);
  const seeds = SANDBOX_ROLES.flatMap((r) => [s.members[r].admin, s.members[r].ops]);
  for (const seed of seeds) assert.match(seed, /^[0-9a-f]{64}$/);
  assert.equal(new Set(seeds).size, 10);
});

test("seeds are stored and rebuild the same signers after a reload", async () => {
  const storage = memoryStorage();
  const first = loadOrCreateSandbox(storage);
  assert.ok(storage.map.has(STORAGE_KEY));
  const again = loadOrCreateSandbox(storage);
  assert.deepEqual(again, first);

  const a = await sandboxSigners(first);
  const b = await sandboxSigners(again);
  for (const role of SANDBOX_ROLES) {
    assert.equal(a[role].admin.address, b[role].admin.address);
    assert.equal(a[role].ops.address, b[role].ops.address);
    assert.notEqual(a[role].admin.address, a[role].ops.address, "trading and payout keys differ");
  }
  // Extractable, unlike generateKeyPairSigner: the key can be exported.
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", a.M.admin.keyPair.privateKey);
  assert.equal(pkcs8.byteLength, 48);
});

test("the cluster address is kept with the keys; reset starts over", () => {
  const storage = memoryStorage();
  const s = loadOrCreateSandbox(storage);
  const withCluster = setSandboxCluster(s, CLUSTER, storage);
  assert.equal(readSandbox(storage)?.cluster, CLUSTER);
  assert.deepEqual(withCluster.members, s.members);

  const fresh = resetSandbox(storage);
  assert.equal(fresh.cluster, null);
  assert.notEqual(fresh.members.M.admin, s.members.M.admin);
  assert.deepEqual(readSandbox(storage), fresh);
});

test("missing, throwing or corrupted storage: the page still gets keys", () => {
  // No storage at all.
  const none = loadOrCreateSandbox(null);
  assert.equal(SANDBOX_ROLES.length, Object.keys(none.members).length);
  assert.equal(writeSandbox(none, null), false);

  // Blocked site data: every access throws.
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
  assert.equal(readSandbox(throwing), null);
  assert.equal(writeSandbox(none, throwing), false);
  assert.ok(loadOrCreateSandbox(throwing).members.D.ops);
  assert.ok(resetSandbox(throwing).members.D.ops);

  // Corrupted or foreign values are ignored and replaced.
  const storage = memoryStorage();
  const valid = newSandboxState();
  for (const raw of [
    "not json",
    JSON.stringify({ ...valid, version: 2 }),
    JSON.stringify({ ...valid, cluster: 5 }),
    JSON.stringify({ ...valid, members: { ...valid.members, L: { admin: "zz", ops: valid.members.L.ops } } }),
    JSON.stringify({ ...valid, members: { M: valid.members.M } }),
  ]) {
    storage.map.set(STORAGE_KEY, raw);
    assert.equal(readSandbox(storage), null, raw.slice(0, 40));
    const replaced = loadOrCreateSandbox(storage);
    assert.deepEqual(readSandbox(storage), replaced);
  }
});

test("a seed must be 64 lowercase hex characters", async () => {
  await assert.rejects(signerFromSeed("AB".repeat(32)), /64 lowercase hex/);
  await assert.rejects(signerFromSeed("ab".repeat(31)), /64 lowercase hex/);
  const s = await signerFromSeed("01".repeat(32));
  assert.equal(s.address, (await signerFromSeed("01".repeat(32))).address);
});
