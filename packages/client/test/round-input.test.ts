// buildSolverInput filters exactly the invoices settle_round accepts and, on the
// demo data, leads the solver to reference-models/demo_expected.json.
// getSettleRoundInstructionFromArgs lays out the accounts the program expects.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { AccountRole, createNoopSigner, generateKeyPairSigner, type Address } from "@solana/kit";
import { solve, toSettleArgs } from "@unknot/solver";
import {
  buildSolverInput,
  getSettleRoundInstructionDataDecoder,
  getSettleRoundInstructionFromArgs,
  InvoiceStatus,
  SOLVER_OPTIONS,
  UNKNOT_PROGRAM_ADDRESS,
  unknotInstructionAccountNames,
  unknotInstructionName,
  getClaimInstruction,
  type RoundSnapshot,
  type SnapshotInvoice,
} from "../src/index.ts";

const EUR = 1_000_000n;
const DAY = 86_400n;
const DELAY = 15n;
const CUTOFF = 1_795_737_615n;

interface Demo {
  members: string[];
  invoices: { id: number; debtor: string; creditor: string; amount_eur: number; days_overdue: number }[];
  round1: { x_eur: number[]; closed_eur: number; budgets_eur: Record<string, number> };
}
const demo = JSON.parse(
  readFileSync(new URL("../../../reference-models/demo_expected.json", import.meta.url), "utf8"),
) as Demo;

const key = async (): Promise<Address> => (await generateKeyPairSigner()).address;

async function demoSnapshot() {
  const member: Record<string, Address> = {};
  const mr: Record<string, Address> = {};
  for (const m of demo.members) {
    member[m] = await key();
    mr[m] = await key();
  }
  const invoices: SnapshotInvoice[] = [];
  for (const inv of demo.invoices) {
    invoices.push({
      address: await key(),
      seller: member[inv.creditor]!,
      debtor: member[inv.debtor]!,
      outstanding: BigInt(inv.amount_eur) * EUR,
      // Due at 00:00 UTC `days_overdue` days before the cutoff's day, accepted one delay before the cutoff.
      dueTs: CUTOFF - BigInt(inv.days_overdue) * DAY,
      acceptedAt: CUTOFF - DELAY,
      status: InvoiceStatus.Accepted,
    });
  }
  const snapshot: RoundSnapshot = {
    round: await key(),
    cutoffTs: CUTOFF,
    eligibilityDelayS: DELAY,
    memberRounds: demo.members.map((m) => ({
      address: mr[m]!,
      member: member[m]!,
      budget: BigInt(demo.round1.budgets_eur[m] ?? 0) * EUR,
    })),
    invoices,
  };
  return { snapshot, member, mr };
}

test("demo round 1 from a chain snapshot: EUR 33,000 closed, same x as the reference", async () => {
  const { snapshot } = await demoSnapshot();
  const { input, memberRoundOf } = buildSolverInput(snapshot);
  assert.equal(input.invoices.length, 10);
  assert.equal(input.maxInvoices, SOLVER_OPTIONS.maxInvoices);
  assert.equal(input.limitMode, SOLVER_OPTIONS.limitMode);
  demo.invoices.forEach((inv, i) => assert.equal(input.invoices[i]!.daysOverdue, inv.days_overdue));

  const result = solve(input);
  assert.equal(result.closed, BigInt(demo.round1.closed_eur) * EUR);
  const xOf = new Map(result.fills.map((f) => [f.invoice, f.x]));
  assert.deepEqual(
    snapshot.invoices.map((inv) => Number((xOf.get(inv.address) ?? 0n) / EUR)),
    demo.round1.x_eur,
  );

  const args = toSettleArgs(result, input.invoices, memberRoundOf);
  for (const a of args.memberRounds) assert.ok(snapshot.memberRounds.some((m) => m.address === a));
});

test("only invoices settle_round accepts reach the solver", async () => {
  const { snapshot, member } = await demoSnapshot();
  const base = snapshot.invoices[0]!;
  const outsider = await key();
  const variants: [string, Partial<SnapshotInvoice>, boolean][] = [
    ["eligible with no second to spare", { acceptedAt: CUTOFF - DELAY }, true],
    ["accepted one second too late", { acceptedAt: CUTOFF - DELAY + 1n }, false],
    ["due exactly at the cutoff", { dueTs: CUTOFF }, true],
    ["due one second after the cutoff", { dueTs: CUTOFF + 1n }, false],
    ["vetoed", { status: InvoiceStatus.Vetoed }, false],
    ["created, not accepted", { status: InvoiceStatus.Created }, false],
    ["disputed", { status: InvoiceStatus.Disputed }, false],
    ["fully set off", { outstanding: 0n }, false],
    ["debtor without a MemberRound", { debtor: outsider }, false],
    ["seller without a MemberRound", { seller: outsider }, false],
  ];
  for (const [label, change, kept] of variants) {
    const inv = { ...base, ...change, address: await key() };
    const { input } = buildSolverInput({ ...snapshot, invoices: [inv] });
    assert.equal(input.invoices.length, kept ? 1 : 0, label);
  }
  // Days are whole days at the cutoff, rounded down.
  const inv = { ...base, dueTs: CUTOFF - 3n * DAY + 1n };
  assert.equal(buildSolverInput({ ...snapshot, invoices: [inv] }).input.invoices[0]!.daysOverdue, 2);
  // Budgets come from the MemberRounds.
  const m = demo.members[0]!;
  assert.equal(buildSolverInput(snapshot).input.budgets?.[member[m]!], BigInt(demo.round1.budgets_eur[m] ?? 0) * EUR);
  assert.throws(() => buildSolverInput(snapshot).memberRoundOf(outsider), /no MemberRound/);
});

test("settle_round instruction: solver, cluster, round, then MemberRounds and invoices, all writable", async () => {
  const { snapshot } = await demoSnapshot();
  const { input, memberRoundOf } = buildSolverInput(snapshot);
  const args = toSettleArgs(solve(input), input.invoices, memberRoundOf);
  const solver = createNoopSigner(await key());
  const cluster = await key();
  const ix = getSettleRoundInstructionFromArgs({ solver, cluster, round: snapshot.round }, args);

  assert.equal(ix.programAddress, UNKNOT_PROGRAM_ADDRESS);
  const accounts = ix.accounts ?? [];
  assert.deepEqual(
    accounts.map((a) => a.address),
    [solver.address, cluster, snapshot.round, ...args.memberRounds, ...args.invoices],
  );
  assert.equal(accounts[0]!.role, AccountRole.READONLY_SIGNER);
  for (const a of accounts.slice(1)) assert.equal(a.role, AccountRole.WRITABLE);

  const data = getSettleRoundInstructionDataDecoder().decode(ix.data!);
  assert.deepEqual(
    data.legs,
    args.legs.map((l) => ({ debtorMr: l.debtorMrIndex, sellerMr: l.sellerMrIndex, x: l.x })),
  );
  assert.equal(unknotInstructionName(ix.data!), "SettleRound");
  assert.deepEqual(unknotInstructionAccountNames(ix.data!), ["solver", "cluster", "round"]);
});

test("instruction names and account names come from the IDL", async () => {
  const k = await key();
  const ix = getClaimInstruction({
    destination: k,
    member: k,
    payoutOwner: k,
    cluster: k,
    round: k,
    memberRound: k,
    vault: k,
    mint: k,
    tokenProgram: k,
    associatedTokenProgram: k,
    payer: createNoopSigner(k),
    systemProgram: k,
  });
  assert.equal(unknotInstructionName(ix.data), "Claim");
  const names = unknotInstructionAccountNames(ix.data);
  assert.equal(names?.[0], "destination", "destination is the first account of claim");
  assert.equal(names?.indexOf("payer"), 10);
  assert.equal(unknotInstructionName(new Uint8Array(8)), null);
  assert.equal(unknotInstructionAccountNames(new Uint8Array(8)), null);
});

test("error names by code match docs/SPEC.md and the program's error enum", async () => {
  const { unknotErrorName } = await import("../src/index.ts");
  const errorsRs = readFileSync(new URL("../../../programs/unknot/src/errors.rs", import.meta.url), "utf8");
  const rust = [...errorsRs.matchAll(/^\s{4}([A-Z][A-Za-z]+),$/gm)].map((m) => m[1]);
  assert.equal(rust.length, 29);
  rust.forEach((name, i) => assert.equal(unknotErrorName(6000 + i), name));
  assert.equal(unknotErrorName(6026n), "WrongPayoutAccount");
  assert.equal(unknotErrorName(2006), null);
  assert.equal(unknotErrorName(6029), null);
});
