// buildSolverInput / planSettlement on the demo cluster: Round 1 of
// reference-models/demo_expected.json, plus every eligibility rule.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { generateKeyPairSigner, type Address } from "@solana/kit";
import { InvoiceStatus, RoundState, type Invoice, type MemberRound } from "../src/generated/index.ts";
import { buildSolverInput, daysOverdue, planSettlement, type Keyed, type RoundSnapshot } from "../src/round-input.ts";
import { customErrorCode, unknotErrorName } from "../src/errors.ts";

interface Demo {
  members: string[];
  invoices: { id: number; debtor: string; creditor: string; amount_eur: number; days_overdue: number }[];
  round1: { x_eur: number[]; closed_eur: number };
}
const demo = JSON.parse(readFileSync(new URL("../../../reference-models/demo_expected.json", import.meta.url), "utf8")) as Demo;

const EUR = 1_000_000n;
const DAY = 86_400n;
const CUTOFF = 1_795_000_000n;
const DELAY = 15n;
const key = async () => (await generateKeyPairSigner()).address;

async function demoSnapshot() {
  const cluster = await key();
  const round = await key();
  const member: Record<string, Address> = {};
  for (const m of demo.members) member[m] = await key();
  const memberRounds: Keyed<MemberRound>[] = [];
  for (const m of demo.members) {
    memberRounds.push({
      address: await key(),
      data: { discriminator: new Uint8Array(8), round, member: member[m]!, budget: 0n, net: 0n, claimed: false, bump: 255 },
    });
  }
  const invoiceById = new Map<number, Address>();
  const invoices: Keyed<Invoice>[] = [];
  for (const inv of demo.invoices) {
    const address = await key();
    invoiceById.set(inv.id, address);
    invoices.push({
      address,
      data: {
        discriminator: new Uint8Array(8),
        cluster,
        invKey: new Uint8Array(32),
        seller: member[inv.creditor]!,
        debtor: member[inv.debtor]!,
        amount: BigInt(inv.amount_eur) * EUR,
        outstanding: BigInt(inv.amount_eur) * EUR,
        dueTs: CUTOFF - BigInt(inv.days_overdue) * DAY - 3_600n, // some hours into the day: floor keeps the day count
        ublHash: new Uint8Array(32),
        status: InvoiceStatus.Accepted,
        acceptedAt: CUTOFF - 1_000n,
        bump: 255,
      },
    });
  }
  const snapshot: RoundSnapshot = {
    round: {
      address: round,
      data: {
        discriminator: new Uint8Array(8),
        cluster,
        id: 1n,
        state: RoundState.Funding,
        solver: await key(),
        cutoffTs: CUTOFF,
        fundingDeadline: CUTOFF + 30n,
        settleDeadline: CUTOFF + 630n,
        totalBudget: 0n,
        totalX: 0n,
        bump: 255,
      },
    },
    cluster: {
      address: cluster,
      data: {
        discriminator: new Uint8Array(8),
        operator: await key(),
        mint: await key(),
        tokenProgram: await key(),
        eligibilityDelayS: DELAY,
        minWindowS: 15n,
        roundCounter: 1n,
        activeRound: 1n,
        bump: 255,
      },
    },
    memberRounds,
    invoices,
  };
  return { snapshot, invoiceById, member };
}

test("daysOverdue = floor((cutoff − due) / 86400)", () => {
  assert.equal(daysOverdue(CUTOFF, CUTOFF), 0);
  assert.equal(daysOverdue(CUTOFF, CUTOFF - DAY + 1n), 0);
  assert.equal(daysOverdue(CUTOFF, CUTOFF - 40n * DAY - 3_600n), 40);
  assert.throws(() => daysOverdue(CUTOFF, CUTOFF + 1n));
});

test("demo Round 1 from chain-shaped accounts closes €33,000 with the reference x", async () => {
  const { snapshot, invoiceById } = await demoSnapshot();
  const input = buildSolverInput(snapshot);
  assert.equal(input.invoices.length, 10);
  assert.deepEqual(
    demo.invoices.map((inv) => input.invoices.find((i) => i.address === invoiceById.get(inv.id))?.daysOverdue),
    demo.invoices.map((inv) => inv.days_overdue),
  );
  const { result, args } = planSettlement(snapshot);
  assert.equal(result.closed, BigInt(demo.round1.closed_eur) * EUR);
  for (const inv of demo.invoices) {
    const fill = result.fills.find((f) => f.invoice === invoiceById.get(inv.id));
    assert.equal(fill?.x ?? 0n, BigInt(demo.round1.x_eur[inv.id]!) * EUR, `invoice ${inv.id}`);
  }
  assert.equal(args.invoices.length, 6);
  assert.equal(args.legs.length, 6);
  const mrs = new Set<string>(snapshot.memberRounds.map((m) => m.address));
  assert.ok(args.memberRounds.every((m) => mrs.has(m)), "remaining accounts are this round's MemberRounds");
});

test("eligibility: status, delay, due date, outstanding, participation, cluster", async () => {
  const { snapshot, member } = await demoSnapshot();
  const inv = snapshot.invoices.map((i) => i.data);
  inv[0]!.status = InvoiceStatus.Created;
  inv[1]!.status = InvoiceStatus.Vetoed;
  inv[2]!.acceptedAt = CUTOFF - DELAY + 1n; // eligible one second after cutoff
  inv[3]!.dueTs = CUTOFF + 1n;
  inv[4]!.outstanding = 0n;
  inv[5]!.cluster = await key();
  // invoice 6 stays; accepted exactly `delay` before cutoff and due exactly at cutoff are eligible
  inv[6]!.acceptedAt = CUTOFF - DELAY;
  inv[6]!.dueTs = CUTOFF;
  // D has no MemberRound: its invoices drop out
  snapshot.memberRounds = snapshot.memberRounds.filter((m) => m.data.member !== member.D);
  const input = buildSolverInput(snapshot);
  const kept = new Set(input.invoices.map((i) => i.address));
  for (const i of [0, 1, 2, 3, 4, 5]) assert.ok(!kept.has(snapshot.invoices[i]!.address), `invoice ${i} excluded`);
  assert.ok(kept.has(snapshot.invoices[6]!.address), "boundary case included");
  assert.ok(input.invoices.every((i) => i.debtor !== member.D && i.seller !== member.D));
  assert.ok(!input.members.includes(member.D!));
  assert.equal(input.maxInvoices, 6);
  assert.equal(input.limitMode, "oldest-first");
});

test("program error names follow the SPEC list", () => {
  assert.equal(unknotErrorName(6000), "InvalidTokenProgram");
  assert.equal(unknotErrorName(6014), "NotSolver");
  assert.equal(unknotErrorName(6017), "InvalidAccount");
  assert.equal(unknotErrorName(6023), "BudgetDeficit");
  assert.equal(unknotErrorName(1), null);
  assert.equal(customErrorCode({ InstructionError: [0, { Custom: 6023 }] }), 6023);
  assert.equal(customErrorCode({ InstructionError: [0, "InvalidAccountData"] }), null);
  assert.equal(customErrorCode(null), null);
});
