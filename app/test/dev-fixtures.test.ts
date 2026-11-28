// Development fixture screens (app/dev/fixtures): never served by a production build, and the ledger they read is the
// demo as the program would have written it (the audit of round 2 passes every check on it).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createSolanaRpcFromTransport, type Address } from "@solana/kit";
import { auditRound } from "../lib/audit/checks.ts";
import { readAudit } from "../lib/audit/read.ts";
import { FIXTURE_SCREENS, fixtureScreen, fixturesEnabled } from "../lib/dev/fixtures/gate.ts";
import { answer, type RpcCall } from "../lib/dev/fixtures/rpc.ts";
import { buildWorld, UNITS_PER_EUR, type Manifest } from "../lib/dev/fixtures/simulate.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const manifest = JSON.parse(read("../../packages/ubl/fixtures/demo/manifest.json")) as Manifest;
const expected = JSON.parse(read("../../reference-models/demo_expected.json")) as {
  round1: { closed_eur: number; cash_used_eur: number };
  round2: { closed_eur: number; cash_used_eur: number; budgets_eur: Record<string, number> };
};

test("fixtures are off in a production build and on in development", () => {
  assert.equal(fixturesEnabled("production"), false);
  assert.equal(fixturesEnabled("development"), true);
  assert.equal(fixturesEnabled("test"), true);
});

test("every fixture page answers 404 (notFound) when fixtures are off", () => {
  for (const page of ["../app/dev/fixtures/page.tsx", "../app/dev/fixtures/[screen]/page.tsx"]) {
    const source = read(page);
    assert.match(source, /if \(!fixturesEnabled\(\)\) notFound\(\);/, `${page} must call notFound() first when fixtures are off`);
  }
  // The client part installs nothing either (the fake server and storage) outside development.
  assert.match(read("../lib/dev/fixtures/install.ts"), /if \(!fixturesEnabled\(\) \|\| typeof window === "undefined"\) return null;/);
});

test("fixture ids are unique and the screenshot script covers every one", () => {
  const ids = FIXTURE_SCREENS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  const script = read("../scripts/design-screenshots.mjs");
  for (const id of ids) assert.ok(script.includes(`"${id}"`), `scripts/design-screenshots.mjs misses ${id}`);
  assert.equal(fixtureScreen("nope"), null);
});

const rpcOf = (ledger: ReturnType<Awaited<ReturnType<typeof buildWorld>>["stage"]>) =>
  createSolanaRpcFromTransport(async <T,>({ payload }: { payload: unknown }) => answer(ledger, payload as RpcCall, ledger.now) as T);

test("the simulated rounds close what the reference model closes", async () => {
  const world = await buildWorld(manifest);
  const eur = (n: number) => BigInt(n) * UNITS_PER_EUR;
  const ledger = world.stage("round2-claimed");
  const rpc = rpcOf(ledger);
  for (const [i, ref] of [expected.round1, expected.round2].entries()) {
    const data = await readAudit(rpc, ledger.rounds[i]! as Address);
    assert.deepEqual(data.errors, []);
    assert.equal(data.round?.data.totalX, eur(ref.closed_eur), `round ${i + 1} closed`);
    const cash = (data.memberRounds ?? []).reduce((s, mr) => s + (mr.data.net > 0n ? mr.data.net : 0n), 0n);
    assert.equal(cash, eur(ref.cash_used_eur), `round ${i + 1} cash`);
  }
  const r2 = await readAudit(rpc, ledger.rounds[1]! as Address);
  assert.equal(r2.round?.data.totalBudget, eur(Object.values(expected.round2.budgets_eur).reduce((a, b) => a + b, 0)));
});

test("the audit fixture passes every check of the audit page", async () => {
  const world = await buildWorld(manifest);
  const ledger = world.stage("round2-claimed");
  const report = auditRound(await readAudit(rpcOf(ledger), ledger.rounds[1]! as Address));
  assert.deepEqual(report.rows.filter((r) => r.status !== "pass").map((r) => `${r.id}: ${"reason" in r ? r.reason : ""}`), []);
  assert.equal(report.allPassed, true);
});
