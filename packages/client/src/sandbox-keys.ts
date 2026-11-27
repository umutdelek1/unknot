// Browser keys for the five demo companies (plan section 6b).
//
// Each member has an `admin` and an `ops` key, both derived from a random 32-byte
// seed with createKeyPairSignerFromPrivateKeyBytes. generateKeyPairSigner is not
// used: WebCrypto makes those keys non-extractable, so they could not be stored.
// The seeds live in localStorage under STORAGE_KEY together with the cluster
// address. These keys hold no SOL; the relayer pays every fee and rent. They only sign.
// payout_owner = admin, so trading (ops) and payout (admin) stay separate.

import {
  createKeyPairSignerFromPrivateKeyBytes,
  type Address,
  type KeyPairSigner,
} from "@solana/kit";

export const STORAGE_KEY = "unknot:sandbox:v1";
/** Demo companies, same ids as packages/ubl/fixtures/demo/manifest.json and reference-models. */
export const SANDBOX_ROLES = ["M", "S1", "S2", "L", "D"] as const;
export type SandboxRole = (typeof SANDBOX_ROLES)[number];

export interface SandboxMemberSeeds {
  /** 32-byte seed, hex. */
  admin: string;
  /** 32-byte seed, hex. */
  ops: string;
}

export interface SandboxState {
  version: 1;
  /** Cluster address once the server has created it; null before. */
  cluster: Address | null;
  members: Record<SandboxRole, SandboxMemberSeeds>;
}

export interface MemberSigners {
  admin: KeyPairSigner;
  ops: KeyPairSigner;
}

/** The subset of the Storage interface used here (tests pass a Map-backed stub). */
export type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const HEX_SEED = /^[0-9a-f]{64}$/;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
  if (!HEX_SEED.test(hex)) throw new Error("seed must be 64 lowercase hex characters");
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function randomSeed(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

/** A fresh sandbox: new seeds for every member, no cluster yet. */
export function newSandboxState(): SandboxState {
  const members = {} as Record<SandboxRole, SandboxMemberSeeds>;
  for (const role of SANDBOX_ROLES) members[role] = { admin: randomSeed(), ops: randomSeed() };
  return { version: 1, cluster: null, members };
}

function isSandboxState(value: unknown): value is SandboxState {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<SandboxState>;
  if (v.version !== 1) return false;
  if (v.cluster !== null && typeof v.cluster !== "string") return false;
  if (typeof v.members !== "object" || v.members === null) return false;
  return SANDBOX_ROLES.every((role) => {
    const m = (v.members as Record<string, Partial<SandboxMemberSeeds> | undefined>)[role];
    return (
      typeof m?.admin === "string" && HEX_SEED.test(m.admin) &&
      typeof m.ops === "string" && HEX_SEED.test(m.ops)
    );
  });
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // access itself can throw (blocked site data, sandboxed iframe)
  }
}

/** Reads the stored sandbox; returns null when absent, unreadable or malformed. */
export function readSandbox(storage: KeyValueStorage | null = defaultStorage()): SandboxState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isSandboxState(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Stores the sandbox; returns false when storage is unavailable (the page still works, keys are just not kept). */
export function writeSandbox(state: SandboxState, storage: KeyValueStorage | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** The stored sandbox, or a new one (stored if possible). A missing cluster means "create new cluster". */
export function loadOrCreateSandbox(storage: KeyValueStorage | null = defaultStorage()): SandboxState {
  const existing = readSandbox(storage);
  if (existing) return existing;
  const fresh = newSandboxState();
  writeSandbox(fresh, storage);
  return fresh;
}

/** Records the cluster created for these keys. */
export function setSandboxCluster(
  state: SandboxState,
  cluster: Address,
  storage: KeyValueStorage | null = defaultStorage(),
): SandboxState {
  const next: SandboxState = { ...state, cluster };
  writeSandbox(next, storage);
  return next;
}

/** Drops the stored keys and cluster ("Create new cluster" starts from here). */
export function resetSandbox(storage: KeyValueStorage | null = defaultStorage()): SandboxState {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    // ignore: a fresh state is returned either way
  }
  return loadOrCreateSandbox(storage);
}

/** Key pair signer from a stored hex seed. The private key stays extractable so it can be exported. */
export async function signerFromSeed(seedHex: string): Promise<KeyPairSigner> {
  return createKeyPairSignerFromPrivateKeyBytes(fromHex(seedHex), true);
}

/** Admin and ops signers for every demo company. */
export async function sandboxSigners(state: SandboxState): Promise<Record<SandboxRole, MemberSigners>> {
  const entries = await Promise.all(
    SANDBOX_ROLES.map(async (role) => {
      const seeds = state.members[role];
      const [admin, ops] = await Promise.all([signerFromSeed(seeds.admin), signerFromSeed(seeds.ops)]);
      return [role, { admin, ops }] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<SandboxRole, MemberSigners>;
}
