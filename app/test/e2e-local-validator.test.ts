// End to end against a local solana-test-validator running the built program
// (target/deploy/unknot.so): the real route handlers, real signatures, the real
// relayer policy (simulation included) and the real program.
//
//   init_cluster (sent here as the operator; no route creates clusters yet)
//   POST /api/operator/add-member → operator-signed add_member, one per member
//   browser: admin co-signs    → POST /api/relay (relayer checks, signs last)
//   ten demo invoices: create_invoice + accept_invoice through the relay
//   POST /api/operator/open-round, deposits (0) through the relay
//   POST /api/solver/settle    → Round 1 closes EUR 33,000 (demo_expected.json)
//   claims through the relay; a recorded attack (attack: true)
//   Round 2 with tEURC budgets → EUR 37,900; S1 claims 3,100 and L 13,500
//   (the relayer funds the payout ATAs); the vault ends at 0.
//   Prefunded addresses (security review 1, H-1): lamports sent in advance to an
//   invoice PDA and to one MemberRound per round do not block the relay.
//
// Skips (and says so) when solana-test-validator or the built program is missing.
// Waits for real windows (eligibility 15 s, funding 30 s): about two minutes.

import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createKeyPairSignerFromPrivateKeyBytes,
  createNoopSigner,
  createSolanaRpc,
  createTransactionMessage,
  getAddressEncoder,
  getBase64Encoder,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  partiallySignTransaction,
  getSignatureFromTransaction,
  lamports,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Instruction,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import { getCreateAccountInstruction, getTransferSolInstruction } from "@solana-program/system";
import {
  getInitializeMint2Instruction,
  getMintSize,
  TOKEN_PROGRAM_ADDRESS as SPL_TOKEN,
} from "@solana-program/token";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  deriveAta,
  deriveClusterPda,
  deriveInvoicePda,
  deriveMemberRoundPda,
  deriveRoundPda,
  deriveVaultAddress,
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
  UNKNOT_PROGRAM_ADDRESS,
  type MemberSigners,
  type SandboxRole,
} from "@unknot/client";
import { invKey, ublHash } from "@unknot/ubl";

const ROOT = new URL("../../", import.meta.url);
const PROGRAM_SO = new URL("target/deploy/unknot.so", ROOT).pathname;
const RPC_PORT = 18_899;
const RPC_URL = `http://127.0.0.1:${RPC_PORT}`;
const EUR = 1_000_000n;
const DAY = 86_400n;
const SYSTEM_PROGRAM = "11111111111111111111111111111111" as Address;

interface Demo {
  members: SandboxRole[];
  invoices: { id: number; debtor: SandboxRole; creditor: SandboxRole; amount_eur: number; days_overdue: number }[];
  round1: { x_eur: number[]; closed_eur: number };
  round2: {
    x_eur: number[];
    closed_eur: number;
    budgets_eur: Record<SandboxRole, number>;
    claims_eur: Record<SandboxRole, number>;
    vault_in_eur: number;
  };
}
const demo = JSON.parse(readFileSync(new URL("reference-models/demo_expected.json", ROOT), "utf8")) as Demo;

function findValidator(): string | null {
  const candidates = [join(homedir(), ".local/share/solana/install/active_release/bin/solana-test-validator")];
  const which = spawnSync("which", ["solana-test-validator"], { encoding: "utf8" });
  if (which.status === 0 && which.stdout.trim()) candidates.unshift(which.stdout.trim());
  return candidates.find((c) => existsSync(c)) ?? null;
}

const validatorBin = findValidator();
const skip = !validatorBin
  ? "solana-test-validator not found"
  : !existsSync(PROGRAM_SO)
    ? "target/deploy/unknot.so missing; run `anchor build`"
    : false;

let validator: ChildProcess | null = null;
let ledger = "";
const rpc = createSolanaRpc(RPC_URL);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 64-byte keypair JSON (solana-keygen format) and its signer. */
async function serverKey(): Promise<{ signer: KeyPairSigner; json: string }> {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const signer = await createKeyPairSignerFromPrivateKeyBytes(seed, true);
  const bytes = [...seed, ...getAddressEncoder().encode(signer.address)];
  return { signer, json: JSON.stringify(bytes) };
}

async function confirm(signature: Signature): Promise<void> {
  for (let i = 0; i < 60; i++) {
    const { value } = await rpc.getSignatureStatuses([signature]).send();
    const s = value[0];
    if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") {
      if (s.err) throw new Error(`transaction ${signature} failed: ${JSON.stringify(s.err, (_, v) => (typeof v === "bigint" ? Number(v) : v))}`);
      return;
    }
    await sleep(500);
  }
  throw new Error(`transaction ${signature} not confirmed`);
}

async function statusErr(signature: Signature): Promise<unknown> {
  for (let i = 0; i < 60; i++) {
    const { value } = await rpc.getSignatureStatuses([signature]).send();
    const s = value[0];
    if (s?.confirmationStatus === "confirmed" || s?.confirmationStatus === "finalized") return s.err;
    await sleep(500);
  }
  throw new Error(`transaction ${signature} not confirmed`);
}

/** A test-only transaction outside the sandbox flow (mint setup, faucet), paid by `payer`. */
async function sendDirect(payer: KeyPairSigner, instructions: Instruction[]): Promise<void> {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const signed = await signTransactionMessageWithSigners(
    pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(payer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(instructions, m),
    ),
  );
  await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64" }).send();
  await confirm(getSignatureFromTransaction(signed));
}

async function chainTime(): Promise<bigint> {
  const slot = await rpc.getSlot({ commitment: "confirmed" }).send();
  const t = await rpc.getBlockTime(slot).send();
  return BigInt(t ?? 0);
}

async function waitForChainTime(t: bigint): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await chainTime()) >= t) return;
    await sleep(1_000);
  }
  throw new Error(`chain time did not reach ${t}`);
}

// Route handlers, imported after the environment is set.
type Handler = (request: Request) => Promise<Response>;
let routes: { cluster: Handler; addMember: Handler; relay: Handler; openRound: Handler; settle: Handler; fund: Handler };
let relayerAddress: Address;
const relayerPlaceholder = (a: Address) => createNoopSigner(a);

async function call(
  handler: Handler,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await handler(
    new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

/** What the browser does: members sign, the relayer's slot stays empty; POST /api/relay. */
async function relay(instructions: Instruction[], signers: KeyPairSigner[], attack = false) {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(relayerAddress, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  const signed = await partiallySignTransaction(signers.map((k) => k.keyPair), compileTransaction(message));
  const transaction = getBase64EncodedWireTransaction(signed);
  return call(routes.relay, attack ? { transaction, attack } : { transaction });
}

async function relayOk(instructions: Instruction[], signers: KeyPairSigner[]): Promise<void> {
  const r = await relay(instructions, signers);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await confirm(r.json.signature as Signature);
}

before(async () => {
  if (skip) return;
  ledger = mkdtempSync(join(tmpdir(), "unknot-e2e-"));
  validator = spawn(
    validatorBin!,
    [
      "--reset",
      "--quiet",
      "--ledger", ledger,
      "--bpf-program", UNKNOT_PROGRAM_ADDRESS, PROGRAM_SO,
      "--rpc-port", String(RPC_PORT),
      "--faucet-port", "19900",
      "--gossip-port", "18000",
      "--dynamic-port-range", "18001-18040",
    ],
    { stdio: "ignore" },
  );
  for (let i = 0; i < 120; i++) {
    try {
      if ((await rpc.getHealth().send()) === "ok" && (await rpc.getSlot().send()) > 2n) return;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  throw new Error("solana-test-validator did not start");
});

after(() => {
  validator?.kill("SIGKILL");
  if (ledger) rmSync(ledger, { recursive: true, force: true });
});

test("sandbox end to end on a local validator: two demo rounds through the API routes", { skip, timeout: 420_000 }, async () => {
  // ---- server keys, tEURC mint, environment -------------------------------------
  const [operator, solver, relayer, faucet] = await Promise.all([serverKey(), serverKey(), serverKey(), serverKey()]);
  for (const k of [relayer, faucet]) {
    const sig = await rpc.requestAirdrop(k.signer.address, lamports(100_000_000_000n)).send();
    await confirm(sig);
  }
  const mint = await serverKey();
  const space = BigInt(getMintSize());
  const rent = await rpc.getMinimumBalanceForRentExemption(space).send();
  await sendDirect(faucet.signer, [
    getCreateAccountInstruction({ payer: faucet.signer, newAccount: mint.signer, lamports: rent, space, programAddress: SPL_TOKEN }),
    getInitializeMint2Instruction({ mint: mint.signer.address, decimals: 6, mintAuthority: faucet.signer.address }),
  ]);
  // Anyone can send lamports to a predictable address before the program creates it
  // (here the rent-exempt minimum of an empty account). Anchor's init then uses System
  // CreateAccountAllowPrefund with the relayer funding the rest, and the relayer must
  // accept that, or the account is locked for good (browser keys hold no SOL).
  const prefund = (address: Address) =>
    sendDirect(faucet.signer, [getTransferSolInstruction({ source: faucet.signer, destination: address, amount: 890_880n })]);
  Object.assign(process.env, {
    SOLANA_RPC_URL: RPC_URL,
    UNKNOT_OPERATOR_KEYPAIR: operator.json,
    UNKNOT_SOLVER_KEYPAIR: solver.json,
    UNKNOT_RELAYER_KEYPAIR: relayer.json,
    UNKNOT_FAUCET_KEYPAIR: faucet.json,
    NEXT_PUBLIC_TEURC_MINT: mint.signer.address,
    UNKNOT_CLUSTER_TOKEN_SECRET: "e2e-local-validator-cluster-token-secret-0123456789",
  });
  relayerAddress = relayer.signer.address;
  routes = {
    cluster: (await import("../app/api/sandbox/cluster/route.ts")).POST,
    addMember: (await import("../app/api/operator/add-member/route.ts")).POST,
    relay: (await import("../app/api/relay/route.ts")).POST,
    openRound: (await import("../app/api/operator/open-round/route.ts")).POST,
    settle: (await import("../app/api/solver/settle/route.ts")).POST,
    fund: (await import("../app/api/sandbox/fund/route.ts")).POST,
  };

  // ---- cluster (POST /api/sandbox/cluster: operator signs, relayer pays), browser keys, add_member ----
  const created = await call(routes.cluster, {});
  assert.equal(created.status, 200, JSON.stringify(created.json));
  const cluster = created.json.cluster as Address;
  const [expectedCluster] = await deriveClusterPda(operator.signer.address, BigInt(created.json.clusterId as string));
  assert.equal(cluster, expectedCluster);
  const token = { "x-cluster-token": created.json.token as string };
  // Without the token the operator routes refuse to act for the cluster.
  const noToken = await call(routes.openRound, { cluster }, { "x-forwarded-for": "198.51.100.200" });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.json.error, "CLUSTER_TOKEN_INVALID");
  const keys: Record<SandboxRole, MemberSigners> = await sandboxSigners(loadOrCreateSandbox(null));
  const vats: Record<SandboxRole, string> = { M: "BE 0100.000.001", S1: "BE0100111112", S2: "BE0100222223", L: "BE0100333334", D: "BE0100444445" };
  const member = {} as Record<SandboxRole, Address>;
  for (const role of SANDBOX_ROLES) {
    const prepared = await call(
      routes.addMember,
      {
        cluster,
        admin: keys[role].admin.address,
        opsKey: keys[role].ops.address,
        name: `Fictional ${role} BV`,
        vat: vats[role],
      },
      token,
    );
    assert.equal(prepared.status, 200, JSON.stringify(prepared.json));
    member[role] = prepared.json.member as Address;
    // The admin co-signs in the browser; the relayer signs last.
    const tx = getTransactionDecoder().decode(getBase64Encoder().encode(prepared.json.transaction as string));
    const cosigned = getBase64EncodedWireTransaction(await partiallySignTransaction([keys[role].admin.keyPair], tx));
    const r = await call(routes.relay, { transaction: cosigned });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    await confirm(r.json.signature as Signature);
  }

  // ---- ten demo invoices, created and accepted through the relay ----------------------
  const now = await chainTime();
  const invoice: Address[] = [];
  for (const inv of demo.invoices) {
    const number = `INV-2026-${String(inv.id + 1).padStart(3, "0")}`;
    const key = invKey(number, 2026);
    const [address] = await deriveInvoicePda(cluster, member[inv.creditor], key);
    invoice.push(address);
    if (inv.id === 0) await prefund(address);
    const sellerOps = keys[inv.creditor].ops;
    const debtorOps = keys[inv.debtor].ops;
    await relayOk(
      [
        getCreateInvoiceInstruction({
          sellerOps,
          payer: relayerPlaceholder(relayer.signer.address),
          cluster,
          seller: member[inv.creditor],
          debtor: member[inv.debtor],
          invoice: address,
          systemProgram: SYSTEM_PROGRAM,
          invKey: key,
          amount: BigInt(inv.amount_eur) * EUR,
          // An hour inside the day, so whole days at the cutoff equal days_overdue.
          dueTs: now - BigInt(inv.days_overdue) * DAY - 3_600n,
          ublHash: ublHash(new TextEncoder().encode(number)),
        }),
        getAcceptInvoiceInstruction({ debtorOps, debtor: member[inv.debtor], invoice: address }),
      ],
      [sellerOps, debtorOps],
    );
  }
  const acceptedAt = (await fetchInvoice(rpc, invoice[invoice.length - 1]!)).data.acceptedAt;
  assert.equal((await fetchInvoice(rpc, invoice[0]!)).data.amount, BigInt(demo.invoices[0]!.amount_eur) * EUR, "prefunded invoice");

  // ---- a round: open, deposit, settle, claim ---------------------------------------------
  // `prefunded`: members whose MemberRound address receives lamports before their deposit.
  async function runRound(roundId: bigint, budgets: Record<SandboxRole, bigint>, prefunded: SandboxRole[]) {
    // Each round from its own client address: the double-click checks add requests, and the
    // per-IP limits of open-round and settle (6 a minute) are not what this test is about.
    const from = { "x-forwarded-for": `198.51.100.${roundId}` };
    const asOperator = { ...token, ...from };
    // A double click: both requests answer after confirmation with the same single transaction.
    const [opened, twin] = await Promise.all([call(routes.openRound, { cluster }, asOperator), call(routes.openRound, { cluster }, asOperator)]);
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
    assert.equal(twin.status, 200, JSON.stringify(twin.json));
    assert.equal(twin.json.signature, opened.json.signature);
    assert.equal(opened.json.roundId, String(roundId));
    await confirm(opened.json.signature as Signature);
    const again = await call(routes.openRound, { cluster }, asOperator);
    assert.equal(again.status, 409);
    assert.equal(again.json.error, "RoundAlreadyActive");
    const [round] = await deriveRoundPda(cluster, roundId);
    const vault = await deriveVaultAddress(round, mint.signer.address, TOKEN_PROGRAM_ADDRESS);
    assert.equal(opened.json.round, round);
    const fundingDeadline = (await fetchRound(rpc, round, { commitment: "confirmed" })).data.fundingDeadline;

    for (const role of prefunded) await prefund((await deriveMemberRoundPda(round, member[role]))[0]);
    for (const role of SANDBOX_ROLES) {
      const ops = keys[role].ops;
      const amount = budgets[role];
      const [source] = await deriveAta(ops.address, mint.signer.address);
      await relayOk(
        [
          getDepositBudgetInstruction({
            ops,
            payer: relayerPlaceholder(relayer.signer.address),
            round,
            cluster,
            member: member[role],
            memberRound: (await deriveMemberRoundPda(round, member[role]))[0],
            vault,
            source: amount > 0n ? source : undefined,
            mint: mint.signer.address,
            tokenProgram: TOKEN_PROGRAM_ADDRESS,
            systemProgram: SYSTEM_PROGRAM,
            amount,
          }),
        ],
        [ops],
      );
    }
    for (const role of prefunded) {
      const mr = (await fetchMemberRound(rpc, (await deriveMemberRoundPda(round, member[role]))[0])).data;
      assert.deepEqual([mr.round, mr.member, mr.budget], [round, member[role], budgets[role]], `prefunded MemberRound of ${role}`);
    }

    // Too early: the program's own check, reported by name.
    const early = await call(routes.settle, { round }, from);
    assert.equal(early.status, 422, JSON.stringify(early.json));
    assert.equal(early.json.error, "DeadlineNotReached");

    await waitForChainTime(fundingDeadline);
    const [settled, settledTwin] = await Promise.all([call(routes.settle, { round }, from), call(routes.settle, { round }, from)]);
    assert.equal(settled.status, 200, JSON.stringify(settled.json));
    assert.equal(settledTwin.status, 200, JSON.stringify(settledTwin.json));
    assert.equal(settledTwin.json.signature, settled.json.signature);
    await confirm(settled.json.signature as Signature);
    const settledAgain = await call(routes.settle, { round }, from);
    assert.equal(settledAgain.status, 409);
    assert.equal(settledAgain.json.error, "WrongPhase");
    const r = (await fetchRound(rpc, round)).data;
    assert.equal(r.state, RoundState.Settled);
    return { round, vault, settled: settled.json };
  }

  async function claim(round: Address, vault: Address, role: SandboxRole, destination?: Address, attack = false) {
    const owner = keys[role].admin.address;
    const [payout] = await deriveAta(owner, mint.signer.address);
    return relay(
      [
        getClaimInstruction({
          destination: destination ?? payout,
          member: member[role],
          payoutOwner: owner,
          cluster,
          round,
          memberRound: (await deriveMemberRoundPda(round, member[role]))[0],
          vault,
          mint: mint.signer.address,
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
          payer: relayerPlaceholder(relayer.signer.address),
          systemProgram: SYSTEM_PROGRAM,
        }),
      ],
      [],
      attack,
    );
  }

  // Round 1 opens once the last invoice is eligible: no cash, EUR 33,000 closed.
  await waitForChainTime(acceptedAt + 15n);
  const zero = Object.fromEntries(SANDBOX_ROLES.map((r) => [r, 0n])) as Record<SandboxRole, bigint>;
  const r1 = await runRound(1n, zero, ["L"]);
  assert.equal(r1.settled.closed, String(BigInt(demo.round1.closed_eur) * EUR));
  for (const [i, inv] of demo.invoices.entries()) {
    const outstanding = (await fetchInvoice(rpc, invoice[i]!)).data.outstanding;
    assert.equal(outstanding, BigInt(inv.amount_eur - demo.round1.x_eur[i]!) * EUR, `invoice ${inv.id} after round 1`);
  }
  for (const role of SANDBOX_ROLES) {
    const r = await claim(r1.round, r1.vault, role);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    await confirm(r.json.signature as Signature);
    assert.equal((await fetchMemberRound(rpc, (await deriveMemberRoundPda(r1.round, member[role]))[0])).data.claimed, true);
  }

  // Attack panel: L's share to an attacker's account. Without the flag the relayer
  // refuses; with it the failure is recorded on chain with its name.
  const attacker = (await serverKey()).signer.address;
  const [attackerAta] = await deriveAta(attacker, mint.signer.address);
  const refused = await claim(r1.round, r1.vault, "L", attackerAta);
  assert.equal(refused.status, 422);
  assert.equal(refused.json.error, "SIMULATION_FAILED");
  const recorded = await claim(r1.round, r1.vault, "L", attackerAta, true);
  assert.equal(recorded.status, 200, JSON.stringify(recorded.json));
  assert.equal((recorded.json.recordedFailure as { name: string }).name, "WrongPayoutAccount");
  assert.deepEqual(
    JSON.parse(JSON.stringify(await statusErr(recorded.json.signature as Signature), (_, v) => (typeof v === "bigint" ? Number(v) : v))),
    { InstructionError: [0, { Custom: 6026 }] },
  );

  // Round 2: POST /api/sandbox/fund mints the budgets into the ops keys' token accounts. Omitting `budgets` asks the
  // server for its chain-derived default (10% of each member's remaining debt): it must equal the reference budgets.
  const budgets = Object.fromEntries(
    SANDBOX_ROLES.map((r) => [r, BigInt(demo.round2.budgets_eur[r]) * EUR]),
  ) as Record<SandboxRole, bigint>;
  const fromIp = { "x-forwarded-for": "198.51.100.77" };
  const noFundToken = await call(routes.fund, { cluster }, fromIp);
  assert.equal(noFundToken.status, 401);
  assert.equal(noFundToken.json.error, "CLUSTER_TOKEN_INVALID");
  // Above the cap (L owes nothing after round 1), a fraction of a cent, a stranger: refused, nothing minted.
  const asFund = { ...token, ...fromIp };
  for (const budgets of [{ [member.L]: String(10_000n) }, { [member.M]: "10001" }, { [attacker]: "10000" }, { [member.M]: String(85_001n * EUR) } /* M still owes €85,000 */]) {
    const refusedFund = await call(routes.fund, { cluster, budgets }, asFund);
    assert.equal(refusedFund.status, 400, JSON.stringify(refusedFund.json));
  }
  for (const role of SANDBOX_ROLES) {
    const [ata] = await deriveAta(keys[role].ops.address, mint.signer.address);
    assert.equal((await rpc.getAccountInfo(ata).send()).value, null, `nothing minted for ${role} by a refused request`);
  }
  const funded = await call(routes.fund, { cluster }, asFund);
  assert.equal(funded.status, 200, JSON.stringify(funded.json));
  assert.equal(funded.json.round, "2");
  assert.equal(funded.json.total, String(BigInt(demo.round2.vault_in_eur) * EUR));
  for (const role of SANDBOX_ROLES) {
    const [ata] = await deriveAta(keys[role].ops.address, mint.signer.address);
    const held = budgets[role] === 0n ? null : BigInt((await rpc.getTokenAccountBalance(ata).send()).value.amount);
    assert.equal(held, budgets[role] === 0n ? null : budgets[role], `ops account of ${role}`);
  }
  // Once per round: the accounts hold the budgets, so a second request is refused by name.
  const fundedAgain = await call(routes.fund, { cluster }, { ...token, "x-forwarded-for": "198.51.100.78" }); // the per-IP limit is 6 a minute
  assert.equal(fundedAgain.status, 409);
  assert.equal(fundedAgain.json.error, "AlreadyFunded");
  const r2 = await runRound(2n, budgets, ["M"]); // M's MemberRound is prefunded (security review 1, H-1)
  assert.equal(r2.settled.closed, String(BigInt(demo.round2.closed_eur) * EUR));
  const balance = async (a: Address) => BigInt((await rpc.getTokenAccountBalance(a).send()).value.amount);
  assert.equal(await balance(r2.vault), BigInt(demo.round2.vault_in_eur) * EUR);

  // Claims: S1 3,100 and L 13,500 into payout ATAs the relayer funds; the others 0, no ATA.
  for (const role of SANDBOX_ROLES) {
    const r = await claim(r2.round, r2.vault, role);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    await confirm(r.json.signature as Signature);
    const [payout] = await deriveAta(keys[role].admin.address, mint.signer.address);
    const expected = BigInt(demo.round2.claims_eur[role]) * EUR;
    if (expected > 0n) {
      assert.equal(await balance(payout), expected, `claim of ${role}`);
    } else {
      assert.equal((await rpc.getAccountInfo(payout).send()).value, null, `no payout ATA for ${role}`);
    }
  }
  assert.equal(await balance(r2.vault), 0n, "the vault is empty after all claims");
});
