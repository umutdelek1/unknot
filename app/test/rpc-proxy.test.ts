// The browser may read through /api/rpc, never write.

import assert from "node:assert/strict";
import { test } from "node:test";
import { UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { BadRequest } from "../app/api/_lib/http.ts";
import { validateRpcRequest } from "../app/api/_lib/rpc-proxy.ts";

const req = (method: string, params: unknown[] = []) => ({ jsonrpc: "2.0", id: 1, method, params });

test("read methods pass", () => {
  for (const m of ["getAccountInfo", "getMultipleAccounts", "getLatestBlockhash", "getSignatureStatuses", "getTransaction"]) {
    assert.equal(validateRpcRequest(req(m)).method, m);
  }
});

test("write and admin methods are refused", () => {
  for (const m of ["sendTransaction", "requestAirdrop", "getVoteAccounts", "getClusterNodes", "sendRawTransaction"]) {
    assert.throws(() => validateRpcRequest(req(m)), BadRequest, m);
  }
});

test("getProgramAccounts only for the unknot program", () => {
  assert.equal(validateRpcRequest(req("getProgramAccounts", [UNKNOT_PROGRAM_ADDRESS, {}])).method, "getProgramAccounts");
  assert.throws(() => validateRpcRequest(req("getProgramAccounts", ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"])), BadRequest);
  assert.throws(() => validateRpcRequest(req("getProgramAccounts", [])), BadRequest);
});

test("batches and malformed requests are refused", () => {
  assert.throws(() => validateRpcRequest([req("getSlot")]), BadRequest);
  assert.throws(() => validateRpcRequest({ ...req("getSlot"), jsonrpc: "1.0" }), BadRequest);
  assert.throws(() => validateRpcRequest({ ...req("getSlot"), id: {} }), BadRequest);
  assert.throws(() => validateRpcRequest({ ...req("getSlot"), params: {} }), BadRequest);
  assert.throws(() => validateRpcRequest(null), BadRequest);
});
