// Two demo rounds on devnet with the real Circle devnet EURC, at 1/1000 scale (SPEC demo flow, plan section 7-P7).
//
//   node scripts/eurc-round.ts [--scale 1000] [--out ../docs/devnet-eurc-run.md] [--state <file outside the repo>]   (run from app/)
//
// Needs app/.env.local (server keys, see scripts/server-env.ts), SOLANA_RPC_URL, and UNKNOT_DEPLOYER_KEYPAIR plus
// the relayer key as the two funding wallets (each holds devnet EURC from the Circle faucet).
//
// It calls the same route handlers as the web app, in process:
//   cluster on the EURC mint → 5 members → 10 invoices from packages/ubl/fixtures/demo-scale-1-<scale>
//   round 1 (no budgets) → claims → budgets moved from the two wallets into the members' ops accounts
//   round 2 (budgets of demo_expected.json / scale) → claims → payouts swept back to the funding wallet.
// Every closed amount is read from the settle response and from chain, and compared with demo_expected.json / scale.
// The sweep at the end is not part of the protocol; it only returns scarce faucet EURC to the wallet.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createKeyPairSignerFromBytes,
  createNoopSigner,
  createSolanaRpc,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getTransactionDecoder,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  getSignatureFromTransaction,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import { getCreateAssociatedTokenIdempotentInstruction, getTransferCheckedInstruction } from "@solana-program/token";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  deriveAta,
  deriveInvoicePda,
  deriveMemberRoundPda,
  deriveRoundPda,
  deriveVaultAddress,
  fetchCluster,
  fetchInvoice,
  fetchMemberRound,
  fetchRound,
  getAcceptInvoiceInstruction,
  getClaimInstruction,
  getCreateInvoiceInstruction,
  getDepositBudgetInstruction,
  loadOrCreateSandbox,
  RoundState,
  sandboxSigners,
  SANDBOX_ROLES,
  TOKEN_PROGRAM_ADDRESS,
  type MemberSigners,
  type SandboxRole,
} from "@unknot/client";

const EURC_MINT = "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr" as Address; // Circle docs: EURC contract addresses, Solana Devnet
const ROOT = new URL("../../", import.meta.url);
const SYSTEM_PROGRAM = "11111111111111111111111111111111" as Address;
const UNIT = 1_000_000n; // 6 decimals

// ---- arguments and environment ------------------------------------------------------------
const argv = process.argv.slice(2);
const arg = (name: string, fallback: string): string => {
  const i = argv.indexOf(name);
  return i >= 0 ? (argv[i + 1] ?? fallback) : fallback;
};
const SCALE = BigInt(arg("--scale", "1000"));
const STATE_FILE = arg("--state", "");
const OUT = arg("--out", new URL("docs/devnet-eurc-run.md", ROOT).pathname);

for (const line of readFileSync(new URL("app/.env.local", ROOT), "utf8").split("\n")) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
  if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!;
}
process.env.NEXT_PUBLIC_TEURC_MINT = EURC_MINT; // the routes read the cluster mint from here
process.env.UNKNOT_RELAY_LIMIT_PER_MINUTE ??= "1000";
const RPC_URL = process.env.SOLANA_RPC_URL;
if (!RPC_URL) throw new Error("SOLANA_RPC_URL is not set");
const rpc = createSolanaRpc(RPC_URL);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const keyBytes = (name: string) => Uint8Array.from(JSON.parse(process.env[name] ?? "[]") as number[]);

interface Demo {
  invoices: { id: number; debtor: SandboxRole; creditor: SandboxRole; amount_eur: number; days_overdue: number }[];
  round1: { x_eur: number[]; closed_eur: number };
  round2: { x_eur: number[]; closed_eur: number; budgets_eur: Record<SandboxRole, number>; claims_eur: Record<SandboxRole, number>; vault_in_eur: number };
}
const demo = JSON.parse(readFileSync(new URL("reference-models/demo_expected.json", ROOT), "utf8")) as Demo;
const manifest = JSON.parse(readFileSync(new URL(`packages/ubl/fixtures/demo-scale-1-${SCALE}/manifest.json`, ROOT), "utf8")) as {
  scale: string;
  companies: { id: SandboxRole; name: string; vat: string }[];
  invoices: { id: number; invoiceNo: string; dueTs: string; seller: SandboxRole; buyer: SandboxRole; amountUnits: string; invKey: string; ublHash: string }[];
};
assert.equal(manifest.scale, `1/${SCALE}`);
/** EUR in the reference model → token units at this scale. */
const scaled = (eur: number): bigint => {
  const v = BigInt(eur) * UNIT;
  assert.equal(v % SCALE, 0n, `${eur} EUR is not a whole number of token units at 1/${SCALE}`);
  assert.equal((v / SCALE) % 10_000n, 0n, `${eur} EUR at 1/${SCALE} is not a whole number of cents`);
  return v / SCALE;
};
const eur = (units: bigint): string => `${units / UNIT}.${String((units % UNIT) / 10_000n).padStart(2, "0")}`;
const hex = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));

// ---- transaction log ------------------------------------------------------------------------
const log: { phase: string; kind: string; signature: string }[] = [];
const record = (phase: string, kind: string, signature: string) => log.push({ phase, kind, signature });
const explorer = (s: string) => `https://explorer.solana.com/tx/${s}?cluster=devnet`;

async function confirm(signature: Signature): Promise<void> {
  for (let i = 0; i < 90; i++) {
    const { value } = await rpc.getSignatureStatuses([signature]).send();
    const s = value[0];
    if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") {
      if (s.err) throw new Error(`transaction ${signature} failed: ${JSON.stringify(s.err, (_, v) => (typeof v === "bigint" ? Number(v) : v))}`);
      return;
    }
    await sleep(1_000);
  }
  throw new Error(`transaction ${signature} not confirmed`);
}

async function chainTime(): Promise<bigint> {
  const slot = await rpc.getSlot({ commitment: "confirmed" }).send();
  return BigInt((await rpc.getBlockTime(slot).send()) ?? 0);
}
async function waitForChainTime(t: bigint): Promise<void> {
  for (let i = 0; i < 180; i++) {
    if ((await chainTime()) >= t) return;
    await sleep(2_000);
  }
  throw new Error(`chain time did not reach ${t}`);
}

/** A transaction outside the sandbox flow, fee payer = first signer. */
async function sendDirect(phase: string, kind: string, payer: KeyPairSigner, instructions: Instruction[]): Promise<void> {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const signed = await signTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(payer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(instructions, m),
    ),
  );
  await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" }).send();
  const signature = getSignatureFromTransaction(signed);
  await confirm(signature);
  record(phase, kind, signature);
}

const balanceOf = async (ata: Address): Promise<bigint> => {
  const r = await rpc.getAccountInfo(ata, { encoding: "base64" }).send();
  if (!r.value) return 0n;
  return BigInt((await rpc.getTokenAccountBalance(ata).send()).value.amount);
};

// ---- route handlers -------------------------------------------------------------------------
type Handler = (request: Request) => Promise<Response>;
let ipCounter = 0;
async function call(handler: Handler, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  ipCounter++;
  const response = await handler(
    new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${(ipCounter % 250) + 1}`, ...headers },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

async function main(): Promise<void> {
  // ---- the mint, as the program will see it -------------------------------------------------
  const mintAccount = await rpc.getAccountInfo(EURC_MINT, { encoding: "jsonParsed" }).send();
  assert.ok(mintAccount.value, "EURC mint not found on devnet");
  assert.equal(mintAccount.value.owner, TOKEN_PROGRAM_ADDRESS, "EURC mint is not owned by the SPL Token program");
  assert.equal(mintAccount.value.space, 82n, "EURC mint has extensions (account is longer than 82 bytes)");

  const deployer = await createKeyPairSignerFromBytes(keyBytes("UNKNOT_DEPLOYER_KEYPAIR"));
  const relayerWallet = await createKeyPairSignerFromBytes(keyBytes("UNKNOT_RELAYER_KEYPAIR"));
  const [deployerAta] = await deriveAta(deployer.address, EURC_MINT);
  const [relayerAta] = await deriveAta(relayerWallet.address, EURC_MINT);
  const before = { deployer: await balanceOf(deployerAta), relayer: await balanceOf(relayerAta) };

  const budgets = Object.fromEntries(SANDBOX_ROLES.map((r) => [r, scaled(demo.round2.budgets_eur[r])])) as Record<SandboxRole, bigint>;
  const budgetTotal = SANDBOX_ROLES.reduce((a, r) => a + budgets[r], 0n);
  console.log(`scale 1/${SCALE}; wallets hold ${eur(before.deployer)} + ${eur(before.relayer)} EURC; round 2 needs ${eur(budgetTotal)}`);
  if (budgetTotal > before.deployer + before.relayer) {
    throw new Error(`not enough EURC at this scale: need ${eur(budgetTotal)}, have ${eur(before.deployer + before.relayer)}; use a larger --scale`);
  }

  const routes = {
    cluster: (await import("../app/api/sandbox/cluster/route.ts")).POST,
    addMember: (await import("../app/api/operator/add-member/route.ts")).POST,
    relay: (await import("../app/api/relay/route.ts")).POST,
    openRound: (await import("../app/api/operator/open-round/route.ts")).POST,
    settle: (await import("../app/api/solver/settle/route.ts")).POST,
  };
  const relayerAddress = (await createKeyPairSignerFromBytes(keyBytes("UNKNOT_RELAYER_KEYPAIR"))).address;
  const noopRelayer = createNoopSigner(relayerAddress);

  /** What the browser does: members sign, the relayer's slot stays empty; POST /api/relay signs last. */
  async function relay(phase: string, kind: string, instructions: Instruction[], signers: KeyPairSigner[]): Promise<void> {
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(relayerAddress, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(instructions, m),
    );
    const signed = await partiallySignTransaction(signers.map((k) => k.keyPair), compileTransaction(message));
    const r = await call(routes.relay, { transaction: getBase64EncodedWireTransaction(signed) });
    assert.equal(r.status, 200, `${kind}: ${JSON.stringify(r.json)}`);
    await confirm(r.json.signature as Signature);
    record(phase, kind, r.json.signature as string);
  }

  // ---- cluster on the EURC mint and five members ----------------------------------------------
  const created = await call(routes.cluster, {});
  assert.equal(created.status, 200, JSON.stringify(created.json));
  const cluster = created.json.cluster as Address;
  record("setup", "init_cluster (mint = EURC)", created.json.signature as string);
  assert.equal((await fetchCluster(rpc, cluster, { commitment: "confirmed" })).data.mint, EURC_MINT);
  const token = { "x-cluster-token": created.json.token as string };
  const sandbox = loadOrCreateSandbox(null);
  // Throwaway member keys. With --state they are kept outside the repo so a failed run can be swept by hand.
  if (STATE_FILE) writeFileSync(STATE_FILE, JSON.stringify(sandbox), { mode: 0o600 });
  const keys: Record<SandboxRole, MemberSigners> = await sandboxSigners(sandbox);
  const member = {} as Record<SandboxRole, Address>;
  for (const role of SANDBOX_ROLES) {
    const company = manifest.companies.find((c) => c.id === role)!;
    const prepared = await call(routes.addMember, { cluster, admin: keys[role].admin.address, opsKey: keys[role].ops.address, name: company.name, vat: company.vat }, token);
    assert.equal(prepared.status, 200, JSON.stringify(prepared.json));
    member[role] = prepared.json.member as Address;
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(prepared.json.transaction as string));
    const cosigned = getBase64EncodedWireTransaction(await partiallySignTransaction([keys[role].admin.keyPair], tx));
    const r = await call(routes.relay, { transaction: cosigned });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    await confirm(r.json.signature as Signature);
    record("setup", `add_member ${role}`, r.json.signature as string);
  }

  // ---- ten scaled invoices from the UBL fixtures ---------------------------------------------
  const invoice: Address[] = [];
  for (const inv of manifest.invoices) {
    const ref = demo.invoices[inv.id]!;
    assert.deepEqual([inv.seller, inv.buyer], [ref.creditor, ref.debtor]);
    assert.equal(BigInt(inv.amountUnits), scaled(ref.amount_eur));
    const [address] = await deriveInvoicePda(cluster, member[inv.seller], hex(inv.invKey));
    invoice.push(address);
    const sellerOps = keys[inv.seller].ops;
    const debtorOps = keys[inv.buyer].ops;
    await relay(
      "setup",
      `create_invoice + accept_invoice ${inv.invoiceNo}`,
      [
        getCreateInvoiceInstruction({
          sellerOps,
          payer: noopRelayer,
          cluster,
          seller: member[inv.seller],
          debtor: member[inv.buyer],
          invoice: address,
          systemProgram: SYSTEM_PROGRAM,
          invKey: hex(inv.invKey),
          amount: BigInt(inv.amountUnits),
          dueTs: BigInt(inv.dueTs),
          ublHash: hex(inv.ublHash),
        }),
        getAcceptInvoiceInstruction({ debtorOps, debtor: member[inv.buyer], invoice: address }),
      ],
      [sellerOps, debtorOps],
    );
  }
  const acceptedAt = (await fetchInvoice(rpc, invoice[invoice.length - 1]!, { commitment: "confirmed" })).data.acceptedAt;

  // ---- a round: open, deposit, settle, claim -----------------------------------------------------
  async function runRound(n: number, roundBudgets: Record<SandboxRole, bigint>) {
    const phase = `round ${n}`;
    const opened = await call(routes.openRound, { cluster }, token);
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
    await confirm(opened.json.signature as Signature);
    record(phase, "open_round", opened.json.signature as string);
    assert.equal(opened.json.roundId, String(n));
    const [round] = await deriveRoundPda(cluster, BigInt(n));
    const vault = await deriveVaultAddress(round, EURC_MINT, TOKEN_PROGRAM_ADDRESS);
    const fundingDeadline = (await fetchRound(rpc, round, { commitment: "confirmed" })).data.fundingDeadline;
    for (const role of SANDBOX_ROLES) {
      const ops = keys[role].ops;
      const [source] = await deriveAta(ops.address, EURC_MINT);
      await relay(
        phase,
        `deposit_budget ${role} ${eur(roundBudgets[role])}`,
        [
          getDepositBudgetInstruction({
            ops,
            payer: noopRelayer,
            round,
            cluster,
            member: member[role],
            memberRound: (await deriveMemberRoundPda(round, member[role]))[0],
            vault,
            source: roundBudgets[role] > 0n ? source : undefined,
            mint: EURC_MINT,
            tokenProgram: TOKEN_PROGRAM_ADDRESS,
            systemProgram: SYSTEM_PROGRAM,
            amount: roundBudgets[role],
          }),
        ],
        [ops],
      );
    }
    await waitForChainTime(fundingDeadline);
    const settled = await call(routes.settle, { round });
    assert.equal(settled.status, 200, JSON.stringify(settled.json));
    await confirm(settled.json.signature as Signature);
    record(phase, "settle_round", settled.json.signature as string);
    assert.equal((await fetchRound(rpc, round, { commitment: "confirmed" })).data.state, RoundState.Settled);
    return { round, vault, closed: BigInt(settled.json.closed as string), cashUsed: BigInt(settled.json.cashUsed as string) };
  }

  async function claimAll(n: number, round: Address, vault: Address): Promise<Record<SandboxRole, bigint>> {
    const paid = {} as Record<SandboxRole, bigint>;
    for (const role of SANDBOX_ROLES) {
      const owner = keys[role].admin.address;
      const [payout] = await deriveAta(owner, EURC_MINT);
      const had = await balanceOf(payout);
      await relay(
        `round ${n} claims`,
        `claim ${role}`,
        [
          getClaimInstruction({
            destination: payout,
            member: member[role],
            payoutOwner: owner,
            cluster,
            round,
            memberRound: (await deriveMemberRoundPda(round, member[role]))[0],
            vault,
            mint: EURC_MINT,
            tokenProgram: TOKEN_PROGRAM_ADDRESS,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
            payer: noopRelayer,
            systemProgram: SYSTEM_PROGRAM,
          }),
        ],
        [],
      );
      assert.equal((await fetchMemberRound(rpc, (await deriveMemberRoundPda(round, member[role]))[0], { commitment: "confirmed" })).data.claimed, true);
      paid[role] = (await balanceOf(payout)) - had;
    }
    return paid;
  }

  // Round 1: no budgets.
  await waitForChainTime(acceptedAt + 15n);
  const zero = Object.fromEntries(SANDBOX_ROLES.map((r) => [r, 0n])) as Record<SandboxRole, bigint>;
  const r1 = await runRound(1, zero);
  assert.equal(r1.closed, scaled(demo.round1.closed_eur), "round 1 closed amount");
  assert.equal(r1.cashUsed, 0n);
  for (const [i, inv] of demo.invoices.entries()) {
    assert.equal((await fetchInvoice(rpc, invoice[i]!, { commitment: "confirmed" })).data.outstanding, scaled(inv.amount_eur - demo.round1.x_eur[i]!), `invoice ${i} after round 1`);
  }
  const paid1 = await claimAll(1, r1.round, r1.vault);
  for (const role of SANDBOX_ROLES) assert.equal(paid1[role], 0n, `round 1 payout of ${role}`);
  console.log(`round 1 closed ${eur(r1.closed)}, cash ${eur(r1.cashUsed)}`);

  // Budgets for round 2 come from the two wallets: M and S1 from the deployer wallet, S2 and D from the other.
  const source: Partial<Record<SandboxRole, { signer: KeyPairSigner; ata: Address }>> = {
    M: { signer: deployer, ata: deployerAta },
    S1: { signer: deployer, ata: deployerAta },
    S2: { signer: relayerWallet, ata: relayerAta },
    D: { signer: relayerWallet, ata: relayerAta },
  };
  const funded = {} as Record<SandboxRole, bigint>;
  for (const role of SANDBOX_ROLES) {
    funded[role] = 0n;
    const from = source[role];
    if (!from || budgets[role] === 0n) continue;
    const [to] = await deriveAta(keys[role].ops.address, EURC_MINT);
    await sendDirect("round 2 funding", `transfer ${eur(budgets[role])} EURC to ops account of ${role}`, from.signer, [
      getCreateAssociatedTokenIdempotentInstruction({ payer: from.signer, ata: to, owner: keys[role].ops.address, mint: EURC_MINT }),
      getTransferCheckedInstruction({ source: from.ata, mint: EURC_MINT, destination: to, authority: from.signer, amount: budgets[role], decimals: 6 }),
    ]);
    funded[role] = await balanceOf(to);
    assert.equal(funded[role], budgets[role], `ops account of ${role}`);
  }

  // Round 2.
  const r2 = await runRound(2, budgets);
  assert.equal(r2.closed, scaled(demo.round2.closed_eur), "round 2 closed amount");
  assert.equal(r2.cashUsed, scaled(15_400), "round 2 cash used");
  assert.equal(await balanceOf(r2.vault), scaled(demo.round2.vault_in_eur), "vault before claims");
  for (const [i, inv] of demo.invoices.entries()) {
    const done = demo.round1.x_eur[i]! + demo.round2.x_eur[i]!;
    assert.equal((await fetchInvoice(rpc, invoice[i]!, { commitment: "confirmed" })).data.outstanding, scaled(inv.amount_eur - done), `invoice ${i} after round 2`);
  }
  const paid2 = await claimAll(2, r2.round, r2.vault);
  for (const role of SANDBOX_ROLES) assert.equal(paid2[role], scaled(demo.round2.claims_eur[role]), `round 2 payout of ${role}`);
  const vaultAfter = await balanceOf(r2.vault);
  assert.equal(vaultAfter, 0n, "vault ends at 0");
  console.log(`round 2 closed ${eur(r2.closed)}, cash ${eur(r2.cashUsed)}, payouts ${SANDBOX_ROLES.map((r) => `${r} ${eur(paid2[r])}`).join(", ")}, vault ${eur(vaultAfter)}`);

  // Sweep the payouts (the members' admin keys are throwaway) back to the deployer wallet.
  for (const role of SANDBOX_ROLES) {
    if (paid2[role] === 0n) continue;
    const admin = keys[role].admin;
    const [payout] = await deriveAta(admin.address, EURC_MINT);
    await sendDirect("sweep (not part of the protocol)", `return ${eur(paid2[role])} EURC from payout of ${role} to the deployer wallet`, deployer, [
      getTransferCheckedInstruction({ source: payout, mint: EURC_MINT, destination: deployerAta, authority: admin, amount: paid2[role], decimals: 6 }),
    ]);
  }
  const after = { deployer: await balanceOf(deployerAta), relayer: await balanceOf(relayerAta) };

  // ---- report -----------------------------------------------------------------------------------
  const [r1Addr] = await deriveRoundPda(cluster, 1n);
  const [r2Addr] = await deriveRoundPda(cluster, 2n);
  const addr = (a: string) => `[\`${a}\`](https://explorer.solana.com/address/${a}?cluster=devnet)`;
  const lines = [
    "# Devnet run: real Circle devnet EURC, two rounds at 1/1000 scale",
    "",
    `Date: ${new Date().toISOString().slice(0, 10)} (UTC). Cluster: devnet. All figures are a simulation: fictional companies, demo invoices divided by ${SCALE}.`,
    "",
    `- Mint: ${addr(EURC_MINT)} (Circle devnet EURC; address from Circle's EURC contract address page, Solana Devnet)`,
    "- Token program: SPL Token (`TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA`), 6 decimals, mint account 82 bytes: no extensions. The program accepts it. Circle holds the mint and freeze authority (`DuYQKfdunafuUqS7h6gugadrAiprxwtwBZFZLAMk4A99`); the freeze risk is out of scope in SPEC (each round has its own short-lived vault).",
    `- Program: ${addr("EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k")}`,
    `- Cluster: ${addr(cluster)}; round 1 ${addr(r1Addr)}; round 2 ${addr(r2Addr)}`,
    `- Scale: 1/${SCALE}. Fixtures: \`packages/ubl/fixtures/demo-scale-1-${SCALE}\` (generated with \`node scripts/gen-ubl-fixtures.ts --scale 1/${SCALE}\`). Every amount is a whole number of cents.`,
    "",
    "## Starting balances of the funding wallets",
    "",
    `| Wallet | EURC before | EURC after |`,
    `|---|---|---|`,
    `| ${addr(deployer.address)} | ${eur(before.deployer)} | ${eur(after.deployer)} |`,
    `| ${addr(relayerWallet.address)} | ${eur(before.relayer)} | ${eur(after.relayer)} |`,
    "",
    "## Results (read from the settle response and from chain accounts)",
    "",
    "| Round | Budgets M / S1 / S2 / L / D | Debt closed | Cash used | Payouts |",
    "|---|---|---|---|---|",
    `| 1 | none | ${eur(r1.closed)} | ${eur(r1.cashUsed)} | none |`,
    `| 2 | ${SANDBOX_ROLES.map((r) => eur(budgets[r])).join(" / ")} (total ${eur(budgetTotal)}) | ${eur(r2.closed)} | ${eur(r2.cashUsed)} | ${SANDBOX_ROLES.filter((r) => paid2[r] > 0n).map((r) => `${r} ${eur(paid2[r])}`).join("; ")}; vault ends at ${eur(vaultAfter)} |`,
    "",
    "Each result equals `reference-models/demo_expected.json` divided by the scale (asserted by the script). The rows under \"sweep\" only move the payouts, which landed at throwaway sandbox keys, back to the deployer wallet.",
    "",
    "## Transactions",
    "",
    "| # | Phase | Step | Explorer |",
    "|---|---|---|---|",
    ...log.map((l, i) => `| ${i + 1} | ${l.phase} | ${l.kind} | [${l.signature.slice(0, 8)}…](${explorer(l.signature)}) |`),
    "",
    "Full signatures:",
    "",
    ...log.map((l, i) => `${i + 1}. \`${l.signature}\``),
    "",
  ];
  writeFileSync(OUT, lines.join("\n"));
  console.log(`wrote ${OUT} (${log.length} transactions)`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.stack : e);
    // Keep the log of what happened so far; a failed run must not be lost.
    writeFileSync(OUT.replace(/\.md$/, ".partial.json"), JSON.stringify(log, null, 2));
    process.exit(1);
  },
);
