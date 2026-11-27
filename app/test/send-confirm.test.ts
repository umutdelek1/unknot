// Server-sent transactions: one transaction per double click, program errors by their SPEC name.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SolanaError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  type Base64EncodedWireTransaction,
  type Rpc,
  type SolanaRpcApi,
} from "@solana/kit";
import { UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { confirmSignature, ProgramRejection, programErrorNameFromLogs, sendAndConfirm } from "../app/api/_lib/confirm.ts";
import { Conflict, errorResponse } from "../app/api/_lib/http.ts";
import { RelayRejection } from "../app/api/_lib/relay-policy.ts";
import { singleFlight } from "../app/api/_lib/single-flight.ts";

const tick = () => new Promise((r) => setTimeout(r, 5));

test("a double click shares one transaction: the second request joins the first", async () => {
  let sent = 0;
  const send = () =>
    singleFlight("settle:R", async () => {
      sent += 1;
      await tick();
      return { signature: `sig${sent}` };
    });
  const [a, b] = await Promise.all([send(), send()]);
  assert.equal(sent, 1);
  assert.deepEqual(a, { signature: "sig1" });
  assert.deepEqual(b, { signature: "sig1" });
  // Once finished, the next request runs again (and reads the new chain state).
  assert.deepEqual(await send(), { signature: "sig2" });
});

test("different keys run independently", async () => {
  let sent = 0;
  const run = (key: string) =>
    singleFlight(key, async () => {
      await tick();
      return ++sent;
    });
  const [a, b] = await Promise.all([run("open-round:A"), run("open-round:B")]);
  assert.deepEqual([a, b].sort(), [1, 2]);
});

test("a failure is shared by the joined request, and the next click may try again", async () => {
  let calls = 0;
  const run = () =>
    singleFlight("open-round:C", async () => {
      calls += 1;
      await tick();
      if (calls === 1) throw new ProgramRejection("RoundAlreadyActive", "transaction failed: RoundAlreadyActive");
      return "ok";
    });
  const results = await Promise.allSettled([run(), run()]);
  assert.equal(calls, 1);
  assert.ok(results.every((r) => r.status === "rejected"));
  assert.equal(await run(), "ok");
  assert.equal(calls, 2);
});

test("SPEC name from unknot failure logs only", () => {
  // 6023 = 0x1787 is BudgetDeficit in the program's error list.
  const logs = [`Program ${UNKNOT_PROGRAM_ADDRESS} invoke [1]`, `Program ${UNKNOT_PROGRAM_ADDRESS} failed: custom program error: 0x1787`];
  assert.equal(programErrorNameFromLogs(logs), "BudgetDeficit");
  assert.equal(programErrorNameFromLogs(["Program 11111111111111111111111111111111 failed: custom program error: 0x0"]), null);
  assert.equal(programErrorNameFromLogs(null), null);
});

const fakeRpc = (opts: { sendError?: unknown; status?: unknown }) =>
  ({
    sendTransaction: () => ({
      send: async () => {
        if (opts.sendError) throw opts.sendError;
        return "SIG";
      },
    }),
    getSignatureStatuses: () => ({ send: async () => ({ value: [opts.status ?? null] }) }),
  }) as unknown as Rpc<SolanaRpcApi>;

const WIRE = "AA==" as Base64EncodedWireTransaction;

test("preflight refusal by the program comes back by its SPEC name", async () => {
  const sendError = new SolanaError(SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, {
    accounts: null,
    logs: [`Program ${UNKNOT_PROGRAM_ADDRESS} failed: custom program error: 0x1787`],
    unitsConsumed: 0n,
  } as never);
  await assert.rejects(sendAndConfirm(fakeRpc({ sendError }), WIRE), (e: unknown) => {
    assert.ok(e instanceof ProgramRejection);
    assert.equal(e.errorName, "BudgetDeficit");
    return true;
  });
});

test("a transaction that fails on chain comes back by its SPEC name, with the signature", async () => {
  const status = { err: { InstructionError: [0, { Custom: 6023 }] }, confirmationStatus: "confirmed" };
  await assert.rejects(confirmSignature(fakeRpc({ status }), "SIG" as never, { pollMs: 1 }), (e: unknown) => {
    assert.ok(e instanceof ProgramRejection);
    assert.deepEqual(e.details, { error: "BudgetDeficit", signature: "SIG" });
    return true;
  });
  assert.equal(await sendAndConfirm(fakeRpc({ status: { err: null, confirmationStatus: "confirmed" } }), WIRE), "SIG");
});

test("other send failures stay SEND_FAILED", async () => {
  await assert.rejects(sendAndConfirm(fakeRpc({ sendError: new Error("socket hang up") }), WIRE), (e: unknown) => {
    assert.ok(e instanceof RelayRejection);
    assert.equal(e.code, "SEND_FAILED");
    return true;
  });
});

test("responses: program rejection 422 and state conflict 409 carry the SPEC name as `error`", async () => {
  const r1 = errorResponse(new ProgramRejection("BudgetDeficit", "transaction failed: BudgetDeficit", { signature: "S" }));
  assert.equal(r1.status, 422);
  assert.deepEqual(await r1.json(), {
    error: "BudgetDeficit",
    message: "transaction failed: BudgetDeficit",
    details: { error: "BudgetDeficit", signature: "S" },
  });
  const r2 = errorResponse(new Conflict("WrongPhase", "round is not in Funding"));
  assert.equal(r2.status, 409);
  assert.deepEqual(await r2.json(), { error: "WrongPhase", message: "round is not in Funding" });
});
