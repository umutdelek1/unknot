// Fraud desk server side (plan 6b): the two fixed settle attacks, offline, on the demo's round 2 state.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { generateKeyPairSigner, type Address, type Blockhash, type KeyPairSigner, type Signature } from "@solana/kit";
import { InvoiceStatus, planSettlement, RoundState, type RoundSnapshot } from "@unknot/client";
import { compareAddresses } from "@unknot/solver";
import {
  EXPECTED_ERROR,
  ineligibleInvoices,
  planIneligible,
  planOverBudget,
  stageAttack,
  type AttackDeps,
  type AttackRpc,
  type AttackScenario,
} from "../app/api/_lib/attack.ts";
import { Conflict } from "../app/api/_lib/http.ts";
import { RelayRejection } from "../app/api/_lib/relay-policy.ts";

const demo = JSON.parse(readFileSync(new URL("../../reference-models/demo_expected.json", import.meta.url), "utf8")) as {
  members: string[];
  invoices: { id: number; debtor: string; creditor: string; amount_eur: number; days_overdue: number }[];
  round1: { x_eur: number[] };
  round2: { budgets_eur: Record<string, number>; closed_eur: number; cash_used_eur: number };
};
const EUR = 1_000_000n;
const CUTOFF = 1_800_000_000n;
const DELAY = 15n;
const addr = async () => (await generateKeyPairSigner()).address;

/** Round 2 of the demo as it is on chain while the funding window is over: budgets deposited, round 1's x already off. */
async function round2(extra: { fakeAcceptedAt?: bigint } = {}) {
  const operator = await addr();
  const cluster = await addr();
  const round = await addr();
  const solver = await generateKeyPairSigner();
  const member = new Map<string, Address>();
  for (const m of demo.members) member.set(m, await addr());
  const invoices = await Promise.all(
    demo.invoices.map(async (inv, i) => ({
      address: await addr(),
      data: {
        discriminator: new Uint8Array(8),
        cluster,
        invKey: new Uint8Array(32),
        seller: member.get(inv.creditor)!,
        debtor: member.get(inv.debtor)!,
        amount: BigInt(inv.amount_eur) * EUR,
        outstanding: BigInt(inv.amount_eur - demo.round1.x_eur[i]!) * EUR,
        dueTs: CUTOFF - BigInt(inv.days_overdue) * 86_400n,
        ublHash: new Uint8Array(32),
        status: InvoiceStatus.Accepted,
        acceptedAt: CUTOFF - 3_600n,
        bump: 255,
      },
    })),
  );
  if (extra.fakeAcceptedAt !== undefined) {
    invoices.push({
      address: await addr(),
      data: {
        ...invoices[0]!.data,
        seller: member.get("S2")!,
        debtor: member.get("M")!,
        amount: 5_000n * EUR,
        outstanding: 5_000n * EUR,
        acceptedAt: extra.fakeAcceptedAt,
      },
    });
  }
  const memberRounds = demo.members.map((m) => ({
    address: addr0(),
    data: { discriminator: new Uint8Array(8), round, member: member.get(m)!, budget: BigInt(demo.round2.budgets_eur[m]!) * EUR, net: 0n, claimed: false, bump: 255 },
  }));
  for (const mr of memberRounds) mr.address = await addr();
  const snapshot = {
    round: {
      address: round,
      data: {
        discriminator: new Uint8Array(8), cluster, id: 2n, state: RoundState.Funding, solver: solver.address,
        cutoffTs: CUTOFF, fundingDeadline: CUTOFF + 30n, settleDeadline: CUTOFF + 630n,
        totalBudget: memberRounds.reduce((s, m) => s + m.data.budget, 0n), totalX: 0n, bump: 255,
      },
    },
    cluster: {
      address: cluster,
      data: { discriminator: new Uint8Array(8), operator, mint: await addr(), tokenProgram: await addr(), eligibilityDelayS: DELAY, minWindowS: 15n, roundCounter: 2n, activeRound: 2n, bump: 255 },
    },
    memberRounds,
    invoices,
  } as unknown as RoundSnapshot;
  return { snapshot, solver, operator, cluster, round };
}
function addr0(): Address {
  return "11111111111111111111111111111111" as Address;
}

test("overbudget: the solver on inflated budgets exceeds the real ones and closes more than the honest round", async () => {
  const { snapshot } = await round2();
  const honest = planSettlement(snapshot);
  assert.equal(honest.result.closed, BigInt(demo.round2.closed_eur) * EUR, "honest plan is the €37,900 of the reference");
  const { plan, deficits } = planOverBudget(snapshot);
  assert.ok(plan.result.closed > honest.result.closed, "the attack tries to close more than the budgets allow");
  assert.ok(plan.args.legs.length <= 6, "still one transaction (6 invoices at most)");
  assert.ok(deficits.length > 0);
  for (const d of deficits) assert.ok(d.net < -d.budget);
  // Valid in every other respect: remaining accounts ascending, as the program demands.
  for (const list of [plan.args.memberRounds, plan.args.invoices]) {
    for (let i = 1; i < list.length; i++) assert.ok(compareAddresses(list[i - 1]!, list[i]!) < 0);
  }
});

test("overbudget: nothing to overspend when every budget covers everything", async () => {
  const { snapshot } = await round2();
  const rich = { ...snapshot, memberRounds: snapshot.memberRounds.map((mr) => ({ ...mr, data: { ...mr.data, budget: 1_000_000n * EUR } })) };
  assert.throws(() => planOverBudget(rich), (e) => e instanceof Conflict && e.code === "ATTACK_NOT_AVAILABLE");
});

test("ineligible: one leg on the invoice accepted inside the delay, none when there is no such invoice", async () => {
  const none = await round2();
  assert.throws(() => planIneligible(none.snapshot), (e) => e instanceof Conflict && e.code === "ATTACK_NOT_READY");

  const { snapshot } = await round2({ fakeAcceptedAt: CUTOFF + 4n });
  const fake = snapshot.invoices.at(-1)!;
  assert.deepEqual(ineligibleInvoices(snapshot).map((i) => i.address), [fake.address]);
  const { args, invoice } = planIneligible(snapshot);
  assert.equal(invoice, fake.address);
  assert.deepEqual(args.invoices, [fake.address]);
  assert.equal(args.legs.length, 1);
  assert.equal(args.memberRounds.length, 2);
  const leg = args.legs[0]!;
  assert.equal(args.memberRounds[leg.debtorMrIndex], snapshot.memberRounds.find((m) => m.data.member === fake.data.debtor)!.address);
  assert.equal(args.memberRounds[leg.sellerMrIndex], snapshot.memberRounds.find((m) => m.data.member === fake.data.seller)!.address);
  assert.ok(compareAddresses(args.memberRounds[0]!, args.memberRounds[1]!) < 0);
  // accepted exactly delay before the cutoff is eligible, one second later is not
  const edge = await round2({ fakeAcceptedAt: CUTOFF - DELAY });
  assert.equal(ineligibleInvoices(edge.snapshot).length, 0);
  const edge2 = await round2({ fakeAcceptedAt: CUTOFF - DELAY + 1n });
  assert.equal(ineligibleInvoices(edge2.snapshot).length, 1);
});

interface Fake {
  rpc: AttackRpc;
  sent: string[];
  simulated: string[];
}
function fakeRpc(snapshot: RoundSnapshot, opts: { now: bigint; simErr: (scenario: AttackScenario) => unknown; scenario: AttackScenario }): Fake {
  const sent: string[] = [];
  const simulated: string[] = [];
  return {
    sent,
    simulated,
    rpc: {
      snapshot: async () => snapshot,
      chainTime: async () => opts.now,
      blockhash: async () => ({ blockhash: (await addr()) as unknown as Blockhash, lastValidBlockHeight: 1n }),
      simulate: async (wire) => {
        simulated.push(wire);
        return { err: opts.simErr(opts.scenario), logs: ["Program log: simulated"] };
      },
      sendRecorded: async (wire) => {
        sent.push(wire);
        return { signature: "5".repeat(64) as Signature, err: opts.simErr(opts.scenario) };
      },
    },
  };
}
const custom = (name: string) => {
  // The error codes come from the generated client; look the code up by name.
  return import("@unknot/client").then((c) => {
    for (let code = 6000; code < 6100; code++) if (c.unknotErrorName(code) === name) return { InstructionError: [2, { Custom: code }] };
    throw new Error(`no code for ${name}`);
  });
};

async function deps(solver: KeyPairSigner, operator: Address, rpc: AttackRpc): Promise<AttackDeps> {
  return { rpc, solver, relayer: await generateKeyPairSigner(), operator };
}

test("stageAttack: simulation rejects with the expected name → reported, sent only when recording", async () => {
  const cases: [AttackScenario, Parameters<typeof round2>[0]][] = [
    ["overbudget", {}],
    ["ineligible", { fakeAcceptedAt: CUTOFF + 4n }],
  ];
  for (const [scenario, extra] of cases) {
    const ctx = await round2(extra);
    const err = await custom(EXPECTED_ERROR[scenario]);
    const sim = fakeRpc(ctx.snapshot, { now: CUTOFF + 31n, simErr: () => err, scenario });
    const d = await deps(ctx.solver, ctx.operator, sim.rpc);
    const base = { cluster: ctx.cluster, round: ctx.round, scenario };

    const dry = await stageAttack(d, { ...base, record: false });
    assert.equal(dry.error, EXPECTED_ERROR[scenario]);
    assert.equal(dry.signature, null);
    assert.equal(sim.sent.length, 0, "a simulation alone sends nothing");

    const rec = await stageAttack(d, { ...base, record: true });
    assert.equal(rec.error, EXPECTED_ERROR[scenario]);
    assert.equal(rec.signature, "5".repeat(64));
    assert.deepEqual(sim.sent, [sim.simulated[1]], "the recorded transaction is the simulated one");
  }
});

test("stageAttack never sends a transaction whose simulation succeeds or fails differently", async () => {
  const ctx = await round2();
  for (const simErr of [() => null, () => ({ InstructionError: [2, { Custom: 1 }] }), () => "BlockhashNotFound"]) {
    const sim = fakeRpc(ctx.snapshot, { now: CUTOFF + 31n, simErr, scenario: "overbudget" });
    await assert.rejects(
      stageAttack(await deps(ctx.solver, ctx.operator, sim.rpc), { cluster: ctx.cluster, round: ctx.round, scenario: "overbudget", record: true }),
      (e) => e instanceof RelayRejection && e.status === 409,
    );
    assert.equal(sim.sent.length, 0);
  }
});

test("stageAttack: wrong cluster, wrong solver, wrong operator, funding still open, window over", async () => {
  const ctx = await round2();
  const err = await custom("BudgetDeficit");
  const sim = fakeRpc(ctx.snapshot, { now: CUTOFF + 31n, simErr: () => err, scenario: "overbudget" });
  const d = await deps(ctx.solver, ctx.operator, sim.rpc);
  const req = { cluster: ctx.cluster, round: ctx.round, scenario: "overbudget" as const, record: false };

  await assert.rejects(stageAttack(d, { ...req, cluster: await addr() }), /does not belong to this cluster/);
  await assert.rejects(stageAttack({ ...d, solver: await generateKeyPairSigner() }, req), /sandbox solver/);
  await assert.rejects(stageAttack({ ...d, operator: await addr() }, req), /sandbox operator/);

  const early = fakeRpc(ctx.snapshot, { now: CUTOFF + 10n, simErr: () => err, scenario: "overbudget" });
  await assert.rejects(stageAttack({ ...d, rpc: early.rpc }, req), (e) => e instanceof Conflict && e.code === "ATTACK_NOT_READY" && /funding closes in 20/.test(e.message));
  const late = fakeRpc(ctx.snapshot, { now: CUTOFF + 700n, simErr: () => err, scenario: "overbudget" });
  await assert.rejects(stageAttack({ ...d, rpc: late.rpc }, req), (e) => e instanceof Conflict && e.code === "ATTACK_NOT_READY");
  assert.equal(early.simulated.length + late.simulated.length, 0, "nothing is even simulated outside the window");
});

test("only devnet or a local validator: serverRpc refuses every other cluster", async () => {
  const { serverRpc, ENV } = await import("../app/api/_lib/server-env.ts");
  const saved = process.env[ENV.rpcUrl];
  try {
    process.env[ENV.rpcUrl] = "https://example.invalid";
    // not local, so it asks for the genesis hash first; an unreachable host is refused as well
    await assert.rejects(serverRpc());
  } finally {
    if (saved === undefined) delete process.env[ENV.rpcUrl];
    else process.env[ENV.rpcUrl] = saved;
  }
});

test("/api/attack: scenario is a fixed list, and a cluster token is required", async () => {
  const { POST } = await import("../app/api/attack/route.ts");
  const { resetRateLimits } = await import("../app/api/_lib/rate-limit.ts");
  resetRateLimits();
  const call = (body: unknown, headers: Record<string, string> = {}) =>
    POST(new Request("http://localhost/api/attack", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
  const cluster = await addr();
  const round = await addr();

  // anything but the two fixed scenarios is refused before the token is even looked at
  for (const scenario of ["settle", "claim", "overbudget; drop", "", 7]) {
    const res = await call({ cluster, round, scenario });
    assert.equal(res.status, 400, `scenario ${JSON.stringify(scenario)}`);
  }
  // no token: 401; the token of another cluster: 403
  const saved = process.env.UNKNOT_CLUSTER_TOKEN_SECRET;
  process.env.UNKNOT_CLUSTER_TOKEN_SECRET = "y".repeat(40);
  try {
    assert.equal((await call({ cluster, round, scenario: "overbudget" })).status, 401);
    const { signClusterToken, CLUSTER_TOKEN_HEADER } = await import("../app/api/_lib/cluster-token.ts");
    const other = signClusterToken(await addr());
    assert.equal((await call({ cluster, round, scenario: "ineligible" }, { [CLUSTER_TOKEN_HEADER]: other })).status, 403);
  } finally {
    if (saved === undefined) delete process.env.UNKNOT_CLUSTER_TOKEN_SECRET;
    else process.env.UNKNOT_CLUSTER_TOKEN_SECRET = saved;
  }
});

test("browser side: error names from JSON replies, including bigint codes printed as strings", async () => {
  const { programErrorName } = await import("../lib/sandbox/api.ts");
  const dup = { err: { InstructionError: [0, { Custom: "0" }] }, logs: ["Allocate: account Address { address: x, base: None } already in use"] };
  assert.equal(programErrorName(dup), "DuplicateInvoice");
  assert.equal(programErrorName({ ...dup, err: { InstructionError: [0, { Custom: 0 }] } }), "DuplicateInvoice");
  assert.equal(programErrorName({ err: { InstructionError: [2, { Custom: "6023" }] } }), "BudgetDeficit");
  assert.equal(programErrorName({ err: { InstructionError: [0, { Custom: "0" }] }, logs: ["something else"] }), null);
});
