// The hand-written PDA helpers must use exactly the program's seeds.
// Three independent witnesses:
//   1. the seed definitions Anchor wrote into the IDL (idl/unknot.json, copied from target/idl by `pnpm codama`),
//      evaluated here by a small generic interpreter;
//   2. the seed prefixes in programs/unknot/src/constants.rs;
//   3. the PDA finders Codama generated from the IDL, and @solana-program/token for the ATA;
//   4. fixed vectors the Rust side derived with Pubkey::find_program_address
//      (test/pda-vectors.json, checked by test_pda_vectors_match_client in programs/unknot).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  generateKeyPairSigner,
  getAddressEncoder,
  getProgramDerivedAddress,
  getU64Encoder,
  isOffCurveAddress,
  type Address,
} from "@solana/kit";
import { findAssociatedTokenPda } from "@solana-program/token";
import {
  deriveAta,
  deriveClusterPda,
  deriveInvoicePda,
  deriveMemberPda,
  deriveMemberRoundPda,
  deriveRoundPda,
  deriveVaultAddress,
  SEED,
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
} from "../src/pdas.ts";
import {
  findClusterPda,
  findInvoicePda,
  findMemberPda,
  findMemberRoundPda,
  UNKNOT_PROGRAM_ADDRESS,
} from "../src/generated/index.ts";

type IdlSeed =
  | { kind: "const"; value: number[] }
  | { kind: "account"; path: string; account?: string }
  | { kind: "arg"; path: string };
interface IdlAccount {
  name: string;
  pda?: { seeds: IdlSeed[] };
}
interface Idl {
  address: string;
  instructions: { name: string; accounts: IdlAccount[] }[];
}

const idl = JSON.parse(readFileSync(new URL("../idl/unknot.json", import.meta.url), "utf8")) as Idl;
const constantsRs = readFileSync(new URL("../../../programs/unknot/src/constants.rs", import.meta.url), "utf8");

const addr = getAddressEncoder();
const u64 = getU64Encoder();
const ROUND_ID_EXPR = "cluster.round_counter.saturating_add(1)";

function pdaSeeds(instruction: string, account: string): IdlSeed[] {
  const ix = idl.instructions.find((i) => i.name === instruction);
  const acc = ix?.accounts.find((a) => a.name === account);
  assert.ok(acc?.pda, `IDL has no pda for ${instruction}.${account}`);
  return acc.pda.seeds;
}

/** Evaluates IDL seeds with the given accounts and args (args already encoded as the program encodes them). */
async function fromIdl(
  instruction: string,
  account: string,
  accounts: Record<string, Address>,
  args: Record<string, Uint8Array>,
): Promise<Address> {
  const seeds = pdaSeeds(instruction, account).map((s) => {
    if (s.kind === "const") return Uint8Array.from(s.value);
    if (s.kind === "arg") {
      const v = args[s.path];
      assert.ok(v, `missing arg ${s.path}`);
      return v;
    }
    const v = s.path in accounts ? addr.encode(accounts[s.path]!) : args[s.path];
    assert.ok(v, `missing account/expression ${s.path}`);
    return v;
  });
  const [pda] = await getProgramDerivedAddress({ programAddress: idl.address as Address, seeds });
  return pda;
}

const rand = (n = 32) => crypto.getRandomValues(new Uint8Array(n));
const key = async () => (await generateKeyPairSigner()).address;

test("program id in the IDL is the generated client's program address", () => {
  assert.equal(idl.address, UNKNOT_PROGRAM_ADDRESS);
});

test("seed prefixes match programs/unknot/src/constants.rs and the IDL", () => {
  const rust: Record<string, string> = {};
  for (const m of constantsRs.matchAll(/pub const (\w+_SEED): &\[u8\] = b"([^"]*)";/g)) rust[m[1]!] = m[2]!;
  assert.deepEqual(rust, {
    CLUSTER_SEED: SEED.cluster,
    MEMBER_SEED: SEED.member,
    INVOICE_SEED: SEED.invoice,
    ROUND_SEED: SEED.round,
    MEMBER_ROUND_SEED: SEED.memberRound,
  });
  const constOf = (ix: string, acc: string) => {
    const first = pdaSeeds(ix, acc)[0];
    assert.equal(first?.kind, "const");
    return new TextDecoder().decode(Uint8Array.from((first as { value: number[] }).value));
  };
  assert.equal(constOf("init_cluster", "cluster"), SEED.cluster);
  assert.equal(constOf("add_member", "member"), SEED.member);
  assert.equal(constOf("create_invoice", "invoice"), SEED.invoice);
  assert.equal(constOf("open_round", "round"), SEED.round);
  assert.equal(constOf("deposit_budget", "member_round"), SEED.memberRound);
});

test("cluster PDA = IDL seeds = Codama", async () => {
  for (const clusterId of [0n, 1n, 42n, 2n ** 64n - 1n]) {
    const operator = await key();
    const [mine, bump] = await deriveClusterPda(operator, clusterId);
    const expected = await fromIdl("init_cluster", "cluster", { operator }, { cluster_id: new Uint8Array(u64.encode(clusterId)) });
    assert.equal(mine, expected);
    assert.deepEqual(await findClusterPda({ operator, clusterId }), [mine, bump]);
  }
});

test("member PDA = IDL seeds = Codama", async () => {
  const cluster = await key();
  const vatHash = rand();
  const [mine, bump] = await deriveMemberPda(cluster, vatHash);
  assert.equal(mine, await fromIdl("add_member", "member", { cluster }, { vat_hash: vatHash }));
  assert.deepEqual(await findMemberPda({ cluster, vatHash }), [mine, bump]);
  await assert.rejects(deriveMemberPda(cluster, rand(31)), /32 bytes/);
});

test("invoice PDA = IDL seeds = Codama (seller Member address is a seed)", async () => {
  const cluster = await key();
  const seller = await key();
  const invKey = rand();
  const [mine, bump] = await deriveInvoicePda(cluster, seller, invKey);
  assert.equal(mine, await fromIdl("create_invoice", "invoice", { cluster, seller }, { inv_key: invKey }));
  assert.deepEqual(await findInvoicePda({ cluster, seller, invKey }), [mine, bump]);
  const [other] = await deriveInvoicePda(cluster, await key(), invKey);
  assert.notEqual(other, mine, "another seller cannot take the same address");
});

test("round PDA = IDL seeds with round_id = round_counter + 1 (u64 LE)", async () => {
  const seeds = pdaSeeds("open_round", "round");
  const idSeed = seeds[2];
  assert.ok(idSeed && idSeed.kind === "account" && idSeed.path === ROUND_ID_EXPR, "open_round derives the id from round_counter + 1");
  const cluster = await key();
  for (const roundCounter of [0n, 1n, 7n]) {
    const roundId = roundCounter + 1n;
    const [mine] = await deriveRoundPda(cluster, roundId);
    const expected = await fromIdl("open_round", "round", { cluster }, { [ROUND_ID_EXPR]: new Uint8Array(u64.encode(roundId)) });
    assert.equal(mine, expected);
  }
});

test("member-round PDA = IDL seeds = Codama", async () => {
  const round = await key();
  const member = await key();
  const [mine, bump] = await deriveMemberRoundPda(round, member);
  assert.equal(mine, await fromIdl("deposit_budget", "member_round", { round, member }, {}));
  assert.deepEqual(await findMemberRoundPda({ round, member }), [mine, bump]);
});

test("vault = ATA(round PDA, mint, token program) with an off-curve owner", async () => {
  const [round] = await deriveRoundPda(await key(), 1n);
  assert.ok(isOffCurveAddress(round), "the round PDA is off the curve");
  const mint = await key();
  for (const tokenProgram of [TOKEN_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS]) {
    const vault = await deriveVaultAddress(round, mint, tokenProgram);
    const [reference] = await findAssociatedTokenPda({ owner: round, mint, tokenProgram });
    assert.equal(vault, reference);
    assert.deepEqual(await deriveAta(round, mint, tokenProgram), await findAssociatedTokenPda({ owner: round, mint, tokenProgram }));
  }
  assert.notEqual(
    await deriveVaultAddress(round, mint, TOKEN_PROGRAM_ADDRESS),
    await deriveVaultAddress(round, mint, TOKEN_2022_PROGRAM_ADDRESS),
  );
});

test("claim reads the same MemberRound seeds that deposit_budget creates", () => {
  assert.deepEqual(pdaSeeds("claim", "member_round"), pdaSeeds("deposit_budget", "member_round"));
});

test("fixed vectors derived by the program (Pubkey::find_program_address)", async () => {
  const v = JSON.parse(readFileSync(new URL("./pda-vectors.json", import.meta.url), "utf8")) as Record<string, string> & {
    inputs: Record<string, string>;
  };
  const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
  const i = v.inputs;
  assert.equal(v.programId, UNKNOT_PROGRAM_ADDRESS);
  const [cluster] = await deriveClusterPda(i.operator as Address, BigInt(i.clusterId!));
  const [member] = await deriveMemberPda(cluster, hex(i.vatHash!));
  const [invoice] = await deriveInvoicePda(cluster, member, hex(i.invKey!));
  const [round1] = await deriveRoundPda(cluster, 1n);
  const [round2] = await deriveRoundPda(cluster, 2n);
  const [memberRound] = await deriveMemberRoundPda(round1, member);
  const mint = i.mint as Address;
  assert.deepEqual(
    {
      cluster,
      member,
      invoice,
      round1,
      round2,
      memberRound,
      vaultToken: await deriveVaultAddress(round1, mint, TOKEN_PROGRAM_ADDRESS),
      vaultToken2022: await deriveVaultAddress(round1, mint, TOKEN_2022_PROGRAM_ADDRESS),
      payoutAta: (await deriveAta(i.payoutOwner as Address, mint))[0],
    },
    {
      cluster: v.cluster,
      member: v.member,
      invoice: v.invoice,
      round1: v.round1,
      round2: v.round2,
      memberRound: v.memberRound,
      vaultToken: v.vaultToken,
      vaultToken2022: v.vaultToken2022,
      payoutAta: v.payoutAta,
    },
  );
});
