// What a juror reads when devnet is slow, the relayer is empty or the server is busy (DESIGN §10, §7.12).

import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../lib/sandbox/api.ts";
import { RELAYER_EMPTY_TEXT, toUiError, waitConfirmed } from "../lib/sandbox/tx.ts";
import type { BrowserRpc } from "../lib/sandbox/chain.ts";

test("a program refusal keeps its SPEC name and is not retryable", () => {
  const ui = toUiError(new ApiError(422, "BudgetDeficit", "transaction failed", "BudgetDeficit"));
  assert.deepEqual(ui, { text: "BudgetDeficit", program: true, kind: "program", retryable: false });
});

test("a confirmation that never comes is a clear timeout with a retry", async () => {
  const rpc = { getSignatureStatuses: () => ({ send: async () => ({ value: [null] }) }) } as unknown as BrowserRpc;
  const err = await waitConfirmed(rpc, "sig", 30).then(
    () => null,
    (e: unknown) => e,
  );
  assert.ok(err instanceof ApiError && err.code === "TIMEOUT");
  const ui = toUiError(err);
  assert.equal(ui.kind, "timeout");
  assert.equal(ui.retryable, true);
  assert.equal(ui.program, false);
  assert.match(ui.text, /Devnet did not confirm the transaction within \d+ s\. It may still land\. Nothing was lost\./);
});

test("a server call that times out is a retryable timeout", () => {
  const ui = toUiError(new ApiError(0, "TIMEOUT", "The server did not answer within 60 s.", null));
  assert.equal(ui.kind, "timeout");
  assert.equal(ui.retryable, true);
});

test("an empty relayer is explained, by the relay's own code and by a fee-payer simulation error", () => {
  const byCode = toUiError(new ApiError(503, "RELAYER_LOW_BALANCE", "The sandbox relayer is out of devnet SOL; the sandbox is read-only until it is refilled.", null));
  assert.equal(byCode.text, RELAYER_EMPTY_TEXT);
  assert.equal(byCode.kind, "relayer");
  assert.equal(byCode.retryable, false);
  const bySim = toUiError(new ApiError(422, "SIMULATION_FAILED", "simulation failed", null, JSON.stringify({ err: "AccountNotFound", logs: [] })));
  assert.equal(bySim.kind, "relayer");
  const byFee = toUiError(new ApiError(422, "SIMULATION_FAILED", "simulation failed", null, JSON.stringify({ err: "InsufficientFundsForFee", logs: null })));
  assert.equal(byFee.kind, "relayer");
});

test("a token's own 'insufficient funds' is not blamed on the relayer", () => {
  const ui = toUiError(new ApiError(422, "SIMULATION_FAILED", "simulation failed", null, JSON.stringify({ err: null, logs: ["Program log: Error: insufficient funds"] })));
  assert.equal(ui.kind, "other");
});

test("rate limit, dropped connection and server errors can be tried again; a bad request cannot", () => {
  assert.equal(toUiError(new ApiError(429, "RATE_LIMITED", "Too many requests; try again shortly.", null)).retryable, true);
  assert.equal(toUiError(new ApiError(0, "NETWORK", "The server did not answer.", null)).kind, "network");
  assert.equal(toUiError(new ApiError(502, "SEND_FAILED", "node is behind", null)).retryable, true);
  assert.equal(toUiError(new ApiError(400, "BAD_REQUEST", "bad", null)).retryable, false);
  assert.equal(toUiError(new Error("boom")).text, "boom");
});
