// Cluster token (plan P11 closing): bound to one cluster, constant-time, never trusted from the browser.

import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { generateKeyPairSigner, type Address } from "@solana/kit";
import {
  CLUSTER_TOKEN_ENV,
  CLUSTER_TOKEN_HEADER,
  requireClusterToken,
  signClusterToken,
  verifyClusterToken,
} from "../app/api/_lib/cluster-token.ts";
import { RelayRejection } from "../app/api/_lib/relay-policy.ts";

const SECRET = "x".repeat(40);
const newAddress = async (): Promise<Address> => (await generateKeyPairSigner()).address;
const request = (token?: string) => new Request("http://localhost/api", { headers: token ? { [CLUSTER_TOKEN_HEADER]: token } : {} });

let saved: string | undefined;
beforeEach(() => {
  saved = process.env[CLUSTER_TOKEN_ENV];
  process.env[CLUSTER_TOKEN_ENV] = SECRET;
});
afterEach(() => {
  if (saved === undefined) delete process.env[CLUSTER_TOKEN_ENV];
  else process.env[CLUSTER_TOKEN_ENV] = saved;
});

function rejection(fn: () => void): RelayRejection {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof RelayRejection, `expected RelayRejection, got ${String(e)}`);
    return e;
  }
  assert.fail("expected a rejection");
}

test("a token verifies for its own cluster and passes requireClusterToken", async () => {
  const cluster = await newAddress();
  const token = signClusterToken(cluster);
  assert.equal(verifyClusterToken(cluster, token), true);
  requireClusterToken(request(token), cluster);
});

test("the token of another cluster is refused (403)", async () => {
  const [a, b] = [await newAddress(), await newAddress()];
  const e = rejection(() => requireClusterToken(request(signClusterToken(a)), b));
  assert.equal(e.code, "CLUSTER_TOKEN_INVALID");
  assert.equal(e.status, 403);
});

test("a request without a token is refused (401)", async () => {
  const e = rejection(() => requireClusterToken(request(), await0()));
  assert.equal(e.status, 401);
  function await0(): Address {
    return "11111111111111111111111111111111" as Address;
  }
});

test("tampered, truncated, extended and non-hex tokens are refused", async () => {
  const cluster = await newAddress();
  const token = signClusterToken(cluster);
  const flipped = token.slice(0, -1) + (token.endsWith("0") ? "1" : "0");
  for (const bad of [flipped, token.slice(0, -2), token + "00", token.slice(0, -1) + "z", "v1.", "", token.replace("v1.", "v2.")]) {
    assert.equal(verifyClusterToken(cluster, bad), false, bad);
  }
});

test("a token made with another secret is refused", async () => {
  const cluster = await newAddress();
  assert.equal(verifyClusterToken(cluster, signClusterToken(cluster, "y".repeat(40))), false);
});

test("without a secret (or a short one) the server is not configured", async () => {
  const cluster = await newAddress();
  const deployer = process.env.UNKNOT_DEPLOYER_KEYPAIR; // without it the secret cannot be derived either
  delete process.env.UNKNOT_DEPLOYER_KEYPAIR;
  try {
    delete process.env[CLUSTER_TOKEN_ENV];
    assert.equal(rejection(() => signClusterToken(cluster)).code, "NOT_CONFIGURED");
    process.env[CLUSTER_TOKEN_ENV] = "short";
    assert.equal(rejection(() => signClusterToken(cluster)).code, "NOT_CONFIGURED");
  } finally {
    if (deployer !== undefined) process.env.UNKNOT_DEPLOYER_KEYPAIR = deployer;
  }
});
