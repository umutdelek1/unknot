// Cluster token: closes the open-endpoint note of plan section 6a/P11.
//
// POST /api/sandbox/cluster returns a token bound to the cluster it created:
// HMAC-SHA256(secret, "unknot:cluster-token:v1:" + cluster address). The operator
// routes (add-member, open-round) sign as the sandbox operator, so they must only
// act for a cluster whose creator holds its token. A token for another cluster,
// a tampered one and a missing one are all refused. Server only.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { Address } from "@solana/kit";
import { derivedClusterTokenSecret } from "./derived-keys.ts";
import { RelayRejection } from "./relay-policy.ts";

export const CLUSTER_TOKEN_ENV = "UNKNOT_CLUSTER_TOKEN_SECRET";
export const CLUSTER_TOKEN_HEADER = "x-cluster-token";

const PREFIX = "v1.";
const CONTEXT = "unknot:cluster-token:v1:";
const MIN_SECRET_LENGTH = 32;

function secretFromEnv(): string {
  // The explicit variable wins; otherwise the secret is derived from UNKNOT_DEPLOYER_KEYPAIR.
  const raw = process.env[CLUSTER_TOKEN_ENV] || derivedClusterTokenSecret();
  if (!raw || raw.length < MIN_SECRET_LENGTH) {
    throw new RelayRejection(
      "NOT_CONFIGURED",
      `server is not configured: ${CLUSTER_TOKEN_ENV} must be set to at least ${MIN_SECRET_LENGTH} characters, or UNKNOT_DEPLOYER_KEYPAIR must be set`,
      503,
    );
  }
  return raw;
}

function mac(cluster: Address, secret: string): Buffer {
  return createHmac("sha256", secret).update(CONTEXT + cluster).digest();
}

export function signClusterToken(cluster: Address, secret: string = secretFromEnv()): string {
  return PREFIX + mac(cluster, secret).toString("hex");
}

/** Constant-time check that `token` was issued for exactly this cluster. */
export function verifyClusterToken(cluster: Address, token: string, secret: string = secretFromEnv()): boolean {
  if (!token.startsWith(PREFIX)) return false;
  const given = Buffer.from(token.slice(PREFIX.length), "hex");
  const expected = mac(cluster, secret);
  // Buffer.from(hex) drops malformed tails; compare the re-encoded form too, so "abcz" cannot pass as "abc".
  return given.length === expected.length && given.toString("hex") === token.slice(PREFIX.length) && timingSafeEqual(given, expected);
}

/** Throws a 401 (no token) or 403 (not valid for this cluster). */
export function requireClusterToken(req: Request, cluster: Address): void {
  const token = req.headers.get(CLUSTER_TOKEN_HEADER);
  if (!token) {
    throw new RelayRejection("CLUSTER_TOKEN_INVALID", "cluster token required (create the cluster through the sandbox)", 401);
  }
  if (!verifyClusterToken(cluster, token)) {
    throw new RelayRejection("CLUSTER_TOKEN_INVALID", "cluster token is not valid for this cluster", 403);
  }
}
