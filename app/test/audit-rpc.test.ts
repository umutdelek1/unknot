import assert from "node:assert/strict";
import { test } from "node:test";
import { auditRpc } from "../lib/audit/rpc.ts";

const origin = "https://sandbox.example";

test("audit reads go directly to the supplied URL, while a blank entry uses the sandbox proxy", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.equal(init.method, "POST");
    const { id, method } = JSON.parse(String(init.body));
    assert.equal(method, "getSlot");
    return new Response(`{"jsonrpc":"2.0","id":${JSON.stringify(id)},"result":9007199254740993}`);
  });
  const endpoint = "https://provider.example/rpc?api-key=example";
  const chosen = auditRpc(origin, endpoint);
  assert.equal(chosen.source, "provider.example");
  assert.equal(await chosen.rpc.getSlot().send(), 9007199254740993n);
  assert.equal(await auditRpc(origin, " ").rpc.getSlot().send(), 9007199254740993n);
  assert.deepEqual(calls, [endpoint, `${origin}/api/rpc`]);
});

test("an invalid or unreachable RPC never falls back to the sandbox proxy", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "https://unreachable.example/");
    throw new TypeError("fetch failed");
  });
  for (const url of ["not a URL", "file:///tmp/rpc", `${origin}/api/rpc?key=example`]) {
    assert.throws(() => auditRpc(origin, url), /RPC URL/);
  }
  await assert.rejects(auditRpc(origin, "https://unreachable.example").rpc.getSlot().send(), /fetch failed/);
  assert.equal(fetch.mock.callCount(), 1);
});
