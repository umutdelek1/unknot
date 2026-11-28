// Server keys derived from the deploy wallet, so a deployment only needs SOLANA_RPC_URL and
// UNKNOT_DEPLOYER_KEYPAIR. The derivation is the one in scripts/lib/keys.ts (single source), the same
// that scripts/server-env.ts uses to write app/.env.local:
//   seed(role) = sha256(deployer 32-byte seed ‖ "unknot:" ‖ role)
// Roles: operator, solver, relayer, faucet, and "cluster-token-secret" (hex of the hash, the HMAC secret).
// Server only. A separate environment variable for a role, when set, wins over the derived value.

import { deployerFromJson, deriveKeypair, deriveSeed, type Keypair } from "../../../../scripts/lib/keys.ts";

export const DEPLOYER_ENV = "UNKNOT_DEPLOYER_KEYPAIR";

let cache: { raw: string; kp: Keypair } | null = null;

/** The deploy wallet from UNKNOT_DEPLOYER_KEYPAIR, or null when it is not set. Never falls back to a file. */
export function deployerFromEnv(): Keypair | null {
  const raw = process.env[DEPLOYER_ENV];
  if (!raw) return null;
  if (!cache || cache.raw !== raw) {
    let kp: Keypair;
    try {
      kp = deployerFromJson(raw);
    } catch {
      // Do not echo the value: it is a secret.
      throw new Error(`${DEPLOYER_ENV} must be a JSON array of 64 bytes (a consistent solana-keygen keypair)`);
    }
    cache = { raw, kp };
  }
  return cache.kp;
}

/** 64-byte keypair of a role, derived from the deployer; null when there is no deployer key. */
export function derivedKeypairBytes(role: string): Uint8Array | null {
  const deployer = deployerFromEnv();
  return deployer ? deriveKeypair(deployer, role).bytes : null;
}

/** HMAC secret of the cluster tokens, derived from the deployer; null when there is no deployer key. */
export function derivedClusterTokenSecret(): string | null {
  const deployer = deployerFromEnv();
  return deployer ? Buffer.from(deriveSeed(deployer, "cluster-token-secret")).toString("hex") : null;
}
