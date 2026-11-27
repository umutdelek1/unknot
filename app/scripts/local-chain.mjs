#!/usr/bin/env node
// Local chain for the sandbox: solana-test-validator with the built program, throwaway server keys
// and a tEURC test mint. Nothing here touches devnet or any key outside E2E_DIR.
//
//   node scripts/local-chain.mjs up     start the validator, fund the relayer, create the mint,
//                                       write $E2E_DIR/app.env (source it before `next dev|start`)
//   node scripts/local-chain.mjs down   stop the validator
//
// Environment: E2E_DIR (default: <os tmpdir>/unknot-e2e), SOLANA_BIN_DIR (default: ~/.local/share/solana/
// install/active_release/bin), RPC_PORT (default 8899).
// Switching to devnet changes nothing in the app but SOLANA_RPC_URL and the key variables.

import { execFileSync, spawn } from "node:child_process";
import { createPrivateKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const dir = process.env.E2E_DIR ?? join(tmpdir(), "unknot-e2e");
const port = Number(process.env.RPC_PORT ?? 8899);
const rpcUrl = `http://127.0.0.1:${port}`;
const solanaBin = process.env.SOLANA_BIN_DIR ?? join(homedir(), ".local/share/solana/install/active_release/bin");
const PROGRAM_ID = "EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k";
const programSo = join(repo, "target/deploy/unknot.so");

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(bytes) {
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

function newKeypair() {
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  const seed = Buffer.from(jwk.d, "base64url");
  const pub = Buffer.from(jwk.x, "base64url");
  return { bytes: Uint8Array.from([...seed, ...pub]), address: base58(pub) };
}

async function rpc(method, params = []) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

async function waitFor(what, fn, ms = 60_000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

async function down() {
  const pidFile = join(dir, "validator.pid");
  if (!existsSync(pidFile)) return console.log("no validator recorded");
  const pid = Number(readFileSync(pidFile, "utf8"));
  try {
    process.kill(pid, "SIGTERM");
    // The faucet and RPC ports stay bound until the process is really gone.
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 250));
      process.kill(pid, 0);
    }
    process.kill(pid, "SIGKILL");
  } catch {
    // process.kill(pid, 0) throws once the process has exited
  }
  console.log(`stopped validator ${pid}`);
  rmSync(pidFile, { force: true });
}

async function up() {
  if (!existsSync(programSo)) throw new Error(`${programSo} not found; run \`anchor build\` first`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  await down();

  const logFile = join(dir, "validator.log");
  const child = spawn(
    join(solanaBin, "solana-test-validator"),
    ["--reset", "--quiet", "--ledger", join(dir, "ledger"), "--rpc-port", String(port), "--bpf-program", PROGRAM_ID, programSo],
    { detached: true, stdio: ["ignore", openSync(logFile, "a"), openSync(logFile, "a")] },
  );
  child.unref();
  writeFileSync(join(dir, "validator.pid"), String(child.pid));
  await waitFor("validator", async () => (await rpc("getHealth")) === "ok");
  await waitFor("first blocks", async () => (await rpc("getSlot")) > 32);

  const keys = { operator: newKeypair(), solver: newKeypair(), relayer: newKeypair(), faucet: newKeypair() };
  const sig = await rpc("requestAirdrop", [keys.relayer.address, 50_000_000_000]);
  await waitFor("airdrop", async () => (await rpc("getSignatureStatuses", [[sig]])).value[0]?.confirmationStatus === "confirmed");

  const mint = await createMint(keys.relayer, keys.faucet.address);

  const env = [
    `SOLANA_RPC_URL=${rpcUrl}`,
    `UNKNOT_OPERATOR_KEYPAIR=${JSON.stringify([...keys.operator.bytes])}`,
    `UNKNOT_SOLVER_KEYPAIR=${JSON.stringify([...keys.solver.bytes])}`,
    `UNKNOT_RELAYER_KEYPAIR=${JSON.stringify([...keys.relayer.bytes])}`,
    `UNKNOT_FAUCET_KEYPAIR=${JSON.stringify([...keys.faucet.bytes])}`,
    `UNKNOT_CLUSTER_TOKEN_SECRET=${randomBytes(32).toString("hex")}`,
    `UNKNOT_RELAY_LIMIT_PER_MINUTE=600`,
    `NEXT_PUBLIC_TEURC_MINT=${mint}`,
    "",
  ].join("\n");
  writeFileSync(join(dir, "app.env"), env, { mode: 0o600 });
  console.log(`validator up on ${rpcUrl}\nmint ${mint}\nrelayer ${keys.relayer.address}\nenv file ${join(dir, "app.env")}`);
}

// ---- tEURC mint: System createAccount (82 bytes, owner Token) + InitializeMint2 (6 decimals, no freeze) ----

function b58decode(s) {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  const out = [];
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

function compact(n) {
  return n < 0x80 ? [n] : [(n & 0x7f) | 0x80, n >> 7];
}

async function createMint(payer, mintAuthority) {
  const mint = newKeypair();
  const rent = await rpc("getMinimumBalanceForRentExemption", [82]);
  const SYSTEM = new Uint8Array(32);
  const TOKEN = b58decode("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
  const u64 = (v) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(v));
    return b;
  };
  const createData = Buffer.concat([Buffer.from([0, 0, 0, 0]), u64(rent), u64(82), Buffer.from(TOKEN)]);
  const initData = Buffer.concat([Buffer.from([20, 6]), Buffer.from(b58decode(mintAuthority)), Buffer.from([0])]);
  // accounts: 0 payer (signer, writable), 1 mint (signer, writable), 2 system, 3 token
  const keys = [b58decode(payer.address), b58decode(mint.address), SYSTEM, TOKEN];
  const { blockhash } = (await rpc("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
  const ix = (programIdx, accounts, data) => [programIdx, ...compact(accounts.length), ...accounts, ...compact(data.length), ...data];
  const message = Buffer.from([
    2, 0, 2, // 2 signers, 0 readonly signed, 2 readonly unsigned
    ...compact(keys.length),
    ...keys.flatMap((k) => [...k]),
    ...b58decode(blockhash),
    ...compact(2),
    ...ix(2, [0, 1], createData),
    ...ix(3, [1], initData),
  ]);
  const signWith = (kp) => sign(null, message, privateKeyOf(kp));
  const wire = Buffer.concat([Buffer.from(compact(2)), signWith(payer), signWith(mint), message]);
  const sig = await rpc("sendTransaction", [wire.toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
  await waitFor("mint creation", async () => (await rpc("getSignatureStatuses", [[sig]])).value[0]?.confirmationStatus === "confirmed");
  return mint.address;
}

function privateKeyOf(kp) {
  const seed = Buffer.from(kp.bytes.slice(0, 32));
  const pub = Buffer.from(kp.bytes.slice(32));
  return createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", d: seed.toString("base64url"), x: pub.toString("base64url") }, format: "jwk" });
}

const cmd = process.argv[2];
if (cmd === "up") await up();
else if (cmd === "down") await down();
else {
  console.error("usage: local-chain.mjs up|down");
  process.exit(2);
}
