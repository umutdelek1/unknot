// Server keys and RPC (plan section 6b). Server only; never import from a client component.
//
// Four separate devnet keys, each a JSON array of 64 bytes (solana-keygen format). A key comes from its own
// environment variable when that is set, else it is derived from UNKNOT_DEPLOYER_KEYPAIR (derived-keys.ts),
// so a deployment needs only SOLANA_RPC_URL and UNKNOT_DEPLOYER_KEYPAIR. They never live in the repo.

import {
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  type Address,
  type KeyPairSigner,
  type Rpc,
  type SolanaRpcApi,
} from "@solana/kit";
import { DEPLOYER_ENV, derivedKeypairBytes } from "./derived-keys.ts";
import devnetAddresses from "../../../../scripts/devnet.json" with { type: "json" };
import { RelayRejection } from "./relay-policy.ts";

export const ENV = {
  rpcUrl: "SOLANA_RPC_URL",
  operator: "UNKNOT_OPERATOR_KEYPAIR",
  solver: "UNKNOT_SOLVER_KEYPAIR",
  relayer: "UNKNOT_RELAYER_KEYPAIR",
  faucet: "UNKNOT_FAUCET_KEYPAIR",
  teurcMint: "NEXT_PUBLIC_TEURC_MINT",
} as const;

export type ServerRole = "operator" | "solver" | "relayer" | "faucet";

const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

function notConfigured(what: string): RelayRejection {
  return new RelayRejection("NOT_CONFIGURED", `server is not configured: ${what}`, 503);
}

export function parseKeypairJson(raw: string, name: string): Uint8Array {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${name} is not valid JSON`);
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 64 ||
    !parsed.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
  ) {
    throw new Error(`${name} must be a JSON array of 64 bytes`);
  }
  return Uint8Array.from(parsed as number[]);
}

const ROLES: readonly ServerRole[] = ["operator", "solver", "relayer", "faucet"];
// Keyed by role and by the variables it is read from, so a changed environment is never answered from a stale entry.
const signerCache = new Map<string, Promise<KeyPairSigner>>();

function cachedSigner(role: ServerRole): Promise<KeyPairSigner> {
  const name = ENV[role];
  const cacheKey = `${role}\0${process.env[name] ?? ""}\0${process.env[DEPLOYER_ENV] ?? ""}`;
  let p = signerCache.get(cacheKey);
  if (!p) {
    p = Promise.resolve()
      .then(() => {
        const raw = process.env[name];
        const bytes = raw ? parseKeypairJson(raw, name) : derivedKeypairBytes(role);
        if (!bytes) throw notConfigured(`${name} is not set (and there is no UNKNOT_DEPLOYER_KEYPAIR to derive it from)`);
        return createKeyPairSignerFromBytes(bytes);
      });
    signerCache.set(cacheKey, p);
    p.catch(() => signerCache.delete(cacheKey));
  }
  return p;
}

/** One server key. The keys must all differ; a shared key would merge roles. */
export async function serverSigner(role: ServerRole): Promise<KeyPairSigner> {
  const signer = await cachedSigner(role);
  for (const other of ROLES) {
    if (other === role) continue;
    const o = await cachedSigner(other).catch(() => null);
    if (o && o.address === signer.address) {
      throw notConfigured(`${ENV[role]} and ${ENV[other]} hold the same key`);
    }
  }
  return signer;
}

let rpcCache: { url: string; rpc: Rpc<SolanaRpcApi>; checked: Promise<void> } | null = null;

function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

/** True when SOLANA_RPC_URL points at a local validator (the UI then labels the network "localnet"). */
export function isLocalRpc(): boolean {
  const url = process.env[ENV.rpcUrl];
  return url !== undefined && isLocalUrl(url);
}

/** RPC for SOLANA_RPC_URL. Refuses any cluster other than devnet (or a local validator). */
export async function serverRpc(): Promise<Rpc<SolanaRpcApi>> {
  const url = process.env[ENV.rpcUrl];
  if (!url) throw notConfigured(`${ENV.rpcUrl} is not set`);
  if (!rpcCache || rpcCache.url !== url) {
    const rpc = createSolanaRpc(url);
    const checked = isLocalUrl(url)
      ? Promise.resolve()
      : rpc
          .getGenesisHash()
          .send()
          .then((hash) => {
            if (hash !== DEVNET_GENESIS_HASH) throw notConfigured("SOLANA_RPC_URL is not a devnet endpoint");
          });
    rpcCache = { url, rpc, checked };
    checked.catch(() => {
      if (rpcCache?.url === url) rpcCache = null;
    });
  }
  await rpcCache.checked;
  return rpcCache.rpc;
}

/** The test mint recorded in scripts/devnet.json (public addresses, no secrets); bundled at build time. */
function devnetJsonMint(): string | undefined {
  const m = (devnetAddresses as { mint?: unknown }).mint;
  return typeof m === "string" && m ? m : undefined;
}

export function teurcMint(): Address {
  const raw = process.env[ENV.teurcMint] || devnetJsonMint();
  if (!raw) throw notConfigured(`${ENV.teurcMint} is not set and scripts/devnet.json has no mint`);
  return address(raw);
}
