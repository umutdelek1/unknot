// A deployment needs only SOLANA_RPC_URL and UNKNOT_DEPLOYER_KEYPAIR: the server keys and the cluster-token
// secret are derived with scripts/lib/keys.ts, the same as scripts/server-env.ts.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, test } from "node:test";
import { deriveKeypair, deriveSeed, keypairFromSeed } from "../../scripts/lib/keys.ts";
import { signClusterToken, verifyClusterToken } from "../app/api/_lib/cluster-token.ts";
import { ENV, serverSigner, teurcMint, type ServerRole } from "../app/api/_lib/server-env.ts";
import { RelayRejection } from "../app/api/_lib/relay-policy.ts";
import devnet from "../../scripts/devnet.json" with { type: "json" };

const NAMES = [...Object.values(ENV), "UNKNOT_DEPLOYER_KEYPAIR", "UNKNOT_CLUSTER_TOKEN_SECRET"];
const ROLES: ServerRole[] = ["operator", "solver", "relayer", "faucet"];
const deployer = keypairFromSeed(randomBytes(32));
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  for (const n of NAMES) {
    saved.set(n, process.env[n]);
    delete process.env[n];
  }
});
afterEach(() => {
  for (const n of NAMES) {
    const v = saved.get(n);
    if (v === undefined) delete process.env[n];
    else process.env[n] = v;
  }
});

test("without separate variables the roles are derived from the deployer, distinct and equal to the scripts", async () => {
  process.env.UNKNOT_DEPLOYER_KEYPAIR = JSON.stringify([...deployer.bytes]);
  const seen = new Set<string>([deployer.address]);
  for (const role of ROLES) {
    const signer = await serverSigner(role);
    assert.equal(signer.address, deriveKeypair(deployer, role).address);
    seen.add(signer.address);
  }
  assert.equal(seen.size, 5);
});

test("a role variable wins over the derived key", async () => {
  process.env.UNKNOT_DEPLOYER_KEYPAIR = JSON.stringify([...deployer.bytes]);
  const own = keypairFromSeed(randomBytes(32));
  process.env[ENV.operator] = JSON.stringify([...own.bytes]);
  assert.equal((await serverSigner("operator")).address, own.address);
});

test("with neither a role variable nor a deployer key the server is not configured", async () => {
  await assert.rejects(serverSigner("relayer"), (e) => e instanceof RelayRejection && e.code === "NOT_CONFIGURED");
});

test("an invalid deployer key is refused without echoing it", async () => {
  process.env.UNKNOT_DEPLOYER_KEYPAIR = "[1,2,3]";
  await assert.rejects(serverSigner("solver"), (e) => e instanceof Error && !e.message.includes("[1,2,3]"));
});

test("the cluster token secret is derived from the deployer, and the variable wins when set", () => {
  process.env.UNKNOT_DEPLOYER_KEYPAIR = JSON.stringify([...deployer.bytes]);
  const cluster = deriveKeypair(deployer, "operator").address as never;
  const derived = Buffer.from(deriveSeed(deployer, "cluster-token-secret")).toString("hex");
  const token = signClusterToken(cluster);
  assert.equal(token, signClusterToken(cluster, derived));
  process.env.UNKNOT_CLUSTER_TOKEN_SECRET = "y".repeat(40);
  assert.equal(verifyClusterToken(cluster, token), false);
});

test("the mint falls back to scripts/devnet.json", () => {
  assert.equal(teurcMint(), devnet.mint);
});
