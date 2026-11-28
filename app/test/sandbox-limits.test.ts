// Security review 2, H-1 and M-4: every server route that makes the relayer pay checks the relayer floor, and a
// sandbox cluster holds at most the demo's members and a bounded number of invoices.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const api = join(import.meta.dirname, "../app/api");
const source = (route: string) => readFileSync(join(api, route, "route.ts"), "utf8");

test("H-1: fund, cluster, add-member, open-round, settle and attack check the relayer floor before spending", () => {
  for (const route of ["sandbox/fund", "sandbox/cluster", "operator/add-member", "operator/open-round", "solver/settle", "attack"]) {
    assert.match(source(route), /requireRelayerFloor\(/, `${route} checks the relayer floor`);
  }
});

test("M-4: add-member refuses a sixth member; cluster creation is limited per IP per hour", () => {
  assert.match(source("operator/add-member"), /MAX_SANDBOX_MEMBERS/);
  assert.match(source("sandbox/cluster"), /CLUSTERS_PER_IP_PER_HOUR/);
});

test("review 2: /api/attack may wait for a recorded transaction, so it declares the same maxDuration as the other routes", () => {
  assert.match(source("attack"), /export const maxDuration = 60;/);
});
