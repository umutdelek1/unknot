// Key derivation and a tiny dependency-free devnet client for the operator scripts.
// Nothing here prints or stores a secret; callers decide where bytes go.

import { createHash } from "node:crypto";
import { createPrivateKey, createPublicKey, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const PROGRAM_ID = "EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

export function b58encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

export function b58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  const out: number[] = [];
  while (n > 0n) {
    out.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of s) {
    if (c !== "1") break;
    out.unshift(0);
  }
  return Uint8Array.from(out);
}

export interface Keypair {
  /** 64 bytes: seed ‖ public key (solana-keygen format). */
  bytes: Uint8Array;
  address: string;
  privateKey: KeyObject;
}

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export function keypairFromSeed(seed: Uint8Array): Keypair {
  if (seed.length !== 32) throw new Error("seed must be 32 bytes");
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: "der", type: "pkcs8" });
  const x = createPublicKey(privateKey).export({ format: "jwk" }).x as string;
  const pub = Buffer.from(x, "base64url");
  return { bytes: Uint8Array.from([...seed, ...pub]), address: b58encode(pub), privateKey };
}

/** Parses a deploy wallet from its JSON array (64 bytes, solana-keygen format) and checks seed and public key agree. */
export function deployerFromJson(raw: string): Keypair {
  const arr = JSON.parse(raw) as number[];
  if (!Array.isArray(arr) || arr.length !== 64) throw new Error("deployer keypair must be a JSON array of 64 bytes");
  const kp = keypairFromSeed(Uint8Array.from(arr.slice(0, 32)));
  if (Buffer.compare(Buffer.from(kp.bytes.slice(32)), Buffer.from(arr.slice(32))) !== 0) throw new Error("deployer keypair is inconsistent");
  return kp;
}

/** The deploy wallet: UNKNOT_DEPLOYER_KEYPAIR (JSON array) or ~/.config/solana/id.json. */
export function loadDeployer(): Keypair {
  return deployerFromJson(process.env.UNKNOT_DEPLOYER_KEYPAIR ?? readFileSync(join(homedir(), ".config/solana/id.json"), "utf8"));
}

/** seed = sha256(deployer 32-byte seed ‖ "unknot:" ‖ role) */
export function deriveSeed(deployer: Keypair, role: string): Uint8Array {
  return createHash("sha256").update(deployer.bytes.slice(0, 32)).update(`unknot:${role}`).digest();
}

export function deriveKeypair(deployer: Keypair, role: string): Keypair {
  return keypairFromSeed(deriveSeed(deployer, role));
}

// ---- minimal JSON-RPC + legacy transactions ----

export function rpcUrl(): string {
  const url = process.env.SOLANA_RPC_URL;
  if (!url) throw new Error("SOLANA_RPC_URL is not set");
  return url;
}

export async function rpc<T = any>(method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(rpcUrl(), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: unknown };
  // Error text can echo the request URL in some providers; keep it to the message only.
  if (body.error) throw new Error(`${method}: ${JSON.stringify((body.error as { message?: string }).message ?? "rpc error")}`);
  return body.result as T;
}

export async function assertDevnet(): Promise<void> {
  const hash = await rpc<string>("getGenesisHash");
  if (hash !== DEVNET_GENESIS_HASH) throw new Error("SOLANA_RPC_URL is not a devnet endpoint");
}

const compact = (n: number): number[] => (n < 0x80 ? [n] : [(n & 0x7f) | 0x80, n >> 7]);
const u64 = (v: bigint | number): Buffer => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
};

export interface Ix {
  programId: string;
  keys: { address: string; signer?: boolean; writable?: boolean }[];
  data: Uint8Array;
}

export const SYSTEM_PROGRAM = "11111111111111111111111111111111";

export const systemTransfer = (from: string, to: string, lamports: bigint): Ix => ({
  programId: SYSTEM_PROGRAM,
  keys: [{ address: from, signer: true, writable: true }, { address: to, writable: true }],
  data: Buffer.concat([Buffer.from([2, 0, 0, 0]), u64(lamports)]),
});

/** Sends a legacy transaction signed by `signers` (first one pays) and waits for confirmation. Returns the signature. */
export async function send(ixs: Ix[], signers: Keypair[]): Promise<string> {
  const payer = signers[0]!;
  type Meta = { signer: boolean; writable: boolean };
  const metas = new Map<string, Meta>([[payer.address, { signer: true, writable: true }]]);
  for (const s of signers) metas.set(s.address, { signer: true, writable: metas.get(s.address)?.writable ?? true });
  for (const ix of ixs) {
    for (const k of ix.keys) {
      const m = metas.get(k.address) ?? { signer: false, writable: false };
      metas.set(k.address, { signer: m.signer || !!k.signer, writable: m.writable || !!k.writable });
    }
    if (!metas.has(ix.programId)) metas.set(ix.programId, { signer: false, writable: false });
  }
  const rank = (m: Meta) => (m.signer ? (m.writable ? 0 : 1) : m.writable ? 2 : 3);
  const order = [...metas.entries()].sort((a, b) => rank(a[1]) - rank(b[1]) || (a[0] === payer.address ? -1 : b[0] === payer.address ? 1 : 0));
  const addrs = order.map(([a]) => a);
  const nSigners = order.filter(([, m]) => m.signer).length;
  const roSigned = order.filter(([, m]) => m.signer && !m.writable).length;
  const roUnsigned = order.filter(([, m]) => !m.signer && !m.writable).length;
  const { blockhash, lastValidBlockHeight } = (await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
  const message = Buffer.from([
    nSigners, roSigned, roUnsigned,
    ...compact(addrs.length),
    ...addrs.flatMap((a) => [...b58decode(a)]),
    ...b58decode(blockhash),
    ...compact(ixs.length),
    ...ixs.flatMap((ix) => [
      addrs.indexOf(ix.programId),
      ...compact(ix.keys.length),
      ...ix.keys.map((k) => addrs.indexOf(k.address)),
      ...compact(ix.data.length),
      ...ix.data,
    ]),
  ]);
  const sigs = addrs.slice(0, nSigners).map((a) => {
    const s = signers.find((k) => k.address === a);
    if (!s) throw new Error(`missing signer ${a}`);
    return sign(null, message, s.privateKey);
  });
  const wire = Buffer.concat([Buffer.from(compact(nSigners)), ...sigs, message]);
  const sig = await rpc<string>("sendTransaction", [wire.toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
  for (let i = 0; i < 90; i++) {
    const st = (await rpc<{ value: ({ confirmationStatus?: string; err?: unknown } | null)[] }>("getSignatureStatuses", [[sig]])).value[0];
    if (st?.err) throw new Error(`transaction failed: ${JSON.stringify(st.err)}`);
    if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") return sig;
    await new Promise((r) => setTimeout(r, 1000));
  }
  void lastValidBlockHeight;
  throw new Error(`timed out confirming ${sig}`);
}

export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerAddr = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;
