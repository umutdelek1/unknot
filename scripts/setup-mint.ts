// Creates the tEURC test mint on devnet, funds the relayer and writes scripts/devnet.json (plan sections 6b, S19).
//
//   node scripts/setup-mint.ts
//
// tEURC: 6 decimals, classic SPL Token (no extensions), mint authority = the faucet key, no freeze authority.
// The mint keypair is derived from the deploy wallet (role "teurc-mint") so a re-run finds the same mint and
// does nothing twice. The deploy wallet pays. The relayer receives 2 SOL once (skipped when it already holds it).
// devnet.json holds public addresses only. Run scripts/server-env.ts first (it reads devnet.json back for the mint).

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PROGRAM_ID, SYSTEM_PROGRAM, TOKEN_PROGRAM, assertDevnet, b58decode, deriveKeypair, explorerAddr, explorerTx,
  loadDeployer, rpc, send, systemTransfer, type Ix,
} from "./lib/keys.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RELAYER_LAMPORTS = 2_000_000_000n;

await assertDevnet();
const deployer = loadDeployer();
const mintKp = deriveKeypair(deployer, "teurc-mint");
const faucet = deriveKeypair(deployer, "faucet");
const relayer = deriveKeypair(deployer, "relayer");
const operator = deriveKeypair(deployer, "operator");
const solver = deriveKeypair(deployer, "solver");

const u64 = (v: number | bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(v));
  return b;
};

const sigs: Record<string, string> = {};
const existing = await rpc<{ value: { owner: string; data: [string, string] } | null }>("getAccountInfo", [mintKp.address, { encoding: "base64" }]);
if (existing.value) {
  if (existing.value.owner !== TOKEN_PROGRAM) throw new Error("mint address exists but is not owned by the SPL Token program");
  console.log(`mint already exists: ${mintKp.address}`);
} else {
  const rent = await rpc<number>("getMinimumBalanceForRentExemption", [82]);
  const createAccount: Ix = {
    programId: SYSTEM_PROGRAM,
    keys: [{ address: deployer.address, signer: true, writable: true }, { address: mintKp.address, signer: true, writable: true }],
    data: Buffer.concat([Buffer.from([0, 0, 0, 0]), u64(rent), u64(82), Buffer.from(b58decode(TOKEN_PROGRAM))]),
  };
  // InitializeMint2 (20): decimals 6, mint authority = faucet, freeze authority = None.
  const initMint: Ix = {
    programId: TOKEN_PROGRAM,
    keys: [{ address: mintKp.address, writable: true }],
    data: Buffer.concat([Buffer.from([20, 6]), Buffer.from(b58decode(faucet.address)), Buffer.from([0])]),
  };
  sigs.mint = await send([createAccount, initMint], [deployer, mintKp]);
  console.log(`created mint ${mintKp.address}\n  ${explorerTx(sigs.mint)}`);
}

const bal = await rpc<{ value: number }>("getBalance", [relayer.address]);
if (BigInt(bal.value) >= RELAYER_LAMPORTS) {
  console.log(`relayer already holds ${bal.value / 1e9} SOL`);
} else {
  sigs.relayerFunding = await send([systemTransfer(deployer.address, relayer.address, RELAYER_LAMPORTS)], [deployer]);
  console.log(`sent 2 SOL to relayer\n  ${explorerTx(sigs.relayerFunding)}`);
}

writeFileSync(
  join(root, "scripts/devnet.json"),
  JSON.stringify(
    {
      network: "devnet",
      programId: PROGRAM_ID,
      mint: mintKp.address,
      mintDecimals: 6,
      deployer: deployer.address,
      operator: operator.address,
      solver: solver.address,
      relayer: relayer.address,
      faucet: faucet.address,
    },
    null,
    2,
  ) + "\n",
);

const info = await rpc<{ value: { data: { parsed: { info: Record<string, unknown> } } } }>("getAccountInfo", [mintKp.address, { encoding: "jsonParsed" }]);
const m = info.value.data.parsed.info;
console.log(`mint check: decimals=${m.decimals} mintAuthority=${m.mintAuthority} freezeAuthority=${m.freezeAuthority} supply=${m.supply}`);
console.log(`mint authority is faucet: ${m.mintAuthority === faucet.address}`);
console.log(explorerAddr(mintKp.address));
