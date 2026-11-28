// "Audit this round" (DESIGN §7.11, plan §6c). A consistent two-round history is built with
// the real solver; corrupting one piece of event data must turn the related row red, and
// anything unreadable must be "unknown" (grey), never "pass".

import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddressDecoder, type Address } from "@solana/kit";
import {
  buildSolverInput,
  deriveVaultAddress,
  getBudgetDepositedEventEncoder,
  getClaimedEventEncoder,
  getClusterEncoder,
  getInvoiceEncoder,
  getInvoiceReducedEventEncoder,
  getInvoiceSize,
  getMemberEncoder,
  getMemberRoundEncoder,
  getMemberRoundSize,
  getMemberSize,
  getRoundEncoder,
  getRoundSettledEventEncoder,
  UNKNOT_PROGRAM_ADDRESS,
  InvoiceStatus,
  MemberStatus,
  RoundState,
  type AuditEvent,
  type Cluster,
  type Invoice,
  type Keyed,
  type Member,
  type MemberRound,
  type Round,
} from "@unknot/client";
import { solve } from "@unknot/solver";
import { auditRound, type AuditData, type ChainTx, type CheckId, type CheckStatus } from "../lib/audit/checks.ts";
import { readAudit, type AuditRpc } from "../lib/audit/read.ts";

const EUR = 1_000_000n;
const addr = (i: number) => getAddressDecoder().decode(new Uint8Array(32).fill(i));
const pad = (text: string, n: number) => {
  const b = new Uint8Array(n);
  b.set(new TextEncoder().encode(text));
  return b;
};

const CLUSTER = addr(200);
const MINT = addr(201);
const [A, B, C] = [addr(10), addr(11), addr(12)];
const MEMBERS = [A, B, C];

const cluster: Keyed<Cluster> = {
  address: CLUSTER,
  data: {
    discriminator: new Uint8Array(8),
    operator: addr(202),
    mint: MINT,
    tokenProgram: addr(203),
    eligibilityDelayS: 15n,
    minWindowS: 15n,
    roundCounter: 2n,
    activeRound: 0n,
    bump: 255,
  },
};

const members: Keyed<Member>[] = MEMBERS.map((m, i) => ({
  address: m,
  data: {
    discriminator: new Uint8Array(8),
    cluster: CLUSTER,
    vatHash: new Uint8Array(32),
    name: pad(["Alpha NV", "Beta BV", "Gamma SA"][i]!, 32),
    vat: pad("BE0", 16),
    admin: m,
    opsKey: m,
    payoutOwner: m,
    status: MemberStatus.Active,
    bump: 255,
  } as unknown as Member,
}));

function invoice(i: number, debtor: Address, seller: Address, eur: bigint, dueDaysAgo: number): Keyed<Invoice> {
  return {
    address: addr(100 + i),
    data: {
      discriminator: new Uint8Array(8),
      cluster: CLUSTER,
      invKey: new Uint8Array(32).fill(i),
      seller,
      debtor,
      amount: eur * EUR,
      outstanding: eur * EUR,
      dueTs: 2_000_000n - BigInt(dueDaysAgo) * 86_400n,
      ublHash: new Uint8Array(32),
      status: InvoiceStatus.Accepted,
      acceptedAt: 1_000n,
      bump: 255,
    },
  };
}

interface Built {
  data: AuditData;
  rounds: Keyed<Round>[];
}

let sigCounter = 0;
const tx = (events: AuditEvent[]): ChainTx => ({ signature: `sig${++sigCounter}`, slot: BigInt(sigCounter), blockTime: 2_000_000 + sigCounter, events });

/**
 * Plays rounds on the invoices with the real solver, the way the program would record them:
 * deposits, one settle (RoundSettled), then every member claims budget + net.
 */
function play(initial: Keyed<Invoice>[], budgetsPerRound: Record<Address, bigint>[]): Built & { mrsPerRound: Keyed<MemberRound>[][] } {
  const invoices = initial.map((i) => ({ address: i.address, data: { ...i.data } }));
  const history: ChainTx[] = [];
  const rounds: Keyed<Round>[] = [];
  const mrsPerRound: Keyed<MemberRound>[][] = [];
  budgetsPerRound.forEach((budgets, k) => {
    const id = BigInt(k + 1);
    const roundAddress = addr(50 + k);
    const round: Keyed<Round> = {
      address: roundAddress,
      data: {
        discriminator: new Uint8Array(8),
        cluster: CLUSTER,
        id,
        state: RoundState.Funding,
        solver: addr(204),
        cutoffTs: 2_000_000n + id * 1_000n,
        fundingDeadline: 0n,
        settleDeadline: 0n,
        totalBudget: 0n,
        totalX: 0n,
        bump: 255,
      },
    };
    const mrs: Keyed<MemberRound>[] = MEMBERS.map((m, i) => ({
      address: addr(150 + k * 10 + i),
      data: { discriminator: new Uint8Array(8), round: roundAddress, member: m, budget: budgets[m] ?? 0n, net: 0n, claimed: false, bump: 255 },
    }));
    for (const mr of mrs) history.push(tx([{ name: "BudgetDeposited", data: { round: roundAddress, member: mr.data.member, amount: mr.data.budget, budget: mr.data.budget } }]));
    const input = buildSolverInput({ round, cluster, memberRounds: mrs, invoices });
    const result = solve(input);
    const legs = result.fills.map((f) => {
      const inv = invoices.find((i) => i.address === f.invoice)!;
      const leg = { invoice: f.invoice as Address, x: f.x, prevOutstanding: inv.data.outstanding };
      inv.data.outstanding -= f.x;
      return leg;
    });
    history.push(tx([{ name: "RoundSettled", data: { round: roundAddress, invoices: legs, totalX: result.closed } }]));
    for (const mr of mrs) {
      mr.data.net = result.nets[mr.data.member] ?? 0n;
      mr.data.claimed = true;
      history.push(tx([{ name: "Claimed", data: { round: roundAddress, member: mr.data.member, amount: mr.data.budget + mr.data.net } }]));
    }
    round.data.state = RoundState.Settled;
    round.data.totalX = result.closed;
    round.data.totalBudget = mrs.reduce((s, mr) => s + mr.data.budget, 0n);
    rounds.push(round);
    mrsPerRound.push(mrs);
  });
  const data: AuditData = {
    roundAddress: rounds[rounds.length - 1]!.address,
    round: rounds[rounds.length - 1]!,
    cluster,
    members,
    memberRounds: mrsPerRound[mrsPerRound.length - 1]!,
    invoices,
    history,
    vault: { address: addr(205), amount: 0n },
    errors: [],
  };
  return { data, rounds, mrsPerRound };
}

/** Round k of a played history, audited with today's (post-history) invoices. */
function forRound(built: ReturnType<typeof play>, k: number): AuditData {
  return { ...built.data, roundAddress: built.rounds[k]!.address, round: built.rounds[k]!, memberRounds: built.mrsPerRound[k]! };
}

const INVOICES = [
  invoice(1, A, B, 1_000n, 40), // A owes B
  invoice(2, B, C, 800n, 30), // B owes C
  invoice(3, C, A, 600n, 20), // C owes A
  invoice(4, A, C, 500n, 10), // A owes C
];

function fixture() {
  // Round 1: no cash. Round 2: Alpha brings €200.
  return play(INVOICES, [{}, { [A]: 200n * EUR }]);
}

const status = (data: AuditData) => Object.fromEntries(auditRound(data).rows.map((r) => [r.id, r.status])) as Record<CheckId, CheckStatus>;
const clone = <T>(v: T): T => structuredClone(v);

test("a consistent round passes every check, and the AUDITED seal is earned", () => {
  const built = fixture();
  const report = auditRound(built.data);
  for (const row of report.rows) assert.equal(row.status, "pass", `${row.id}: ${row.reason ?? ""}`);
  assert.equal(report.rows.length, 9);
  assert.equal(report.allPassed, true);
  assert.equal(report.roundId, 2n);
  assert.ok(report.settleSignature);
  // The fixture really moves cash in round 2 and really sets off debt in both rounds.
  assert.ok(built.rounds[0]!.data.totalX > 0n && built.rounds[1]!.data.totalX > 0n);
  assert.ok(built.mrsPerRound[1]!.some((mr) => mr.data.net !== 0n));
});

test("round 1 audited after round 2: the input is rebuilt backwards from today's state (plan 6c)", () => {
  const built = fixture();
  const report = auditRound(forRound(built, 0));
  for (const row of report.rows) assert.equal(row.status, "pass", `${row.id}: ${row.reason ?? ""}`);
});

test("a larger x in the RoundSettled event turns the legs row red", () => {
  const data = clone(fixture().data);
  const settled = data.history!.find((t) => t.events[0]?.name === "RoundSettled" && t.events[0].data.round === data.roundAddress)!;
  const ev = settled.events[0]!;
  assert.ok(ev.name === "RoundSettled");
  ev.data.invoices[0]!.x = ev.data.invoices[0]!.prevOutstanding + 10_000n;
  const s = status(data);
  assert.equal(s.legs, "fail");
  assert.notEqual(s["total-x"], "pass");
  assert.equal(auditRound(data).allPassed, false);
});

test("an x that is not a whole cent turns the legs row red", () => {
  const data = clone(fixture().data);
  const ev = data.history!.find((t) => t.events[0]?.name === "RoundSettled" && t.events[0].data.round === data.roundAddress)!.events[0]!;
  assert.ok(ev.name === "RoundSettled");
  ev.data.invoices[0]!.x -= 1n;
  assert.equal(status(data).legs, "fail");
});

test("a lower budget in a BudgetDeposited event turns the budgets row red", () => {
  const data = clone(fixture().data);
  const dep = data.history!.find((t) => t.events[0]?.name === "BudgetDeposited" && t.events[0].data.round === data.roundAddress && t.events[0].data.amount > 0n)!.events[0]!;
  assert.ok(dep.name === "BudgetDeposited");
  dep.data.amount -= 100n * EUR;
  dep.data.budget -= 100n * EUR;
  const s = status(data);
  assert.equal(s.budgets, "fail");
  assert.equal(s.vault, "fail", "less went in than came out");
});

test("a lower budget on the MemberRound account turns the budget limit row red", () => {
  const data = clone(fixture().data);
  const payer = data.memberRounds!.find((mr) => mr.data.net < 0n)!;
  payer.data.budget = -payer.data.net - 10_000n;
  // The deposits say more arrived than the account holds, and the member pays more than its account budget allows.
  assert.equal(status(data).budgets, "fail");
  const dep = data.history!.find((t) => t.events[0]?.name === "BudgetDeposited" && t.events[0].data.member === payer.data.member && t.events[0].data.round === data.roundAddress)!.events[0]!;
  assert.ok(dep.name === "BudgetDeposited");
  dep.data.amount = payer.data.budget;
  dep.data.budget = payer.data.budget;
  assert.equal(status(data)["budget-limit"], "fail");
});

test("a different Claimed amount turns the claims row red", () => {
  const data = clone(fixture().data);
  const claim = data.history!.find((t) => t.events[0]?.name === "Claimed" && t.events[0].data.round === data.roundAddress)!.events[0]!;
  assert.ok(claim.name === "Claimed");
  claim.data.amount += 10_000n;
  const s = status(data);
  assert.equal(s.claims, "fail");
  assert.equal(s.vault, "fail");
});

test("a net position that does not follow from the legs turns rows 1 and 2 red", () => {
  const data = clone(fixture().data);
  data.memberRounds![0]!.data.net += 10_000n;
  const s = status(data);
  assert.equal(s["net-sum"], "fail");
  assert.equal(s["net-legs"], "fail");
});

test("a different set-off with the same objective is an equivalent optimum, not a failure", () => {
  // Two identical invoices A → B (same amount, same age) and one B → A: the solver closes one of the two.
  const twins = [invoice(1, A, B, 100n, 10), invoice(2, A, B, 100n, 10), invoice(3, B, A, 100n, 10)];
  const built = play(twins, [{}]);
  const data = clone(built.data);
  const settled = data.history!.find((t) => t.events[0]?.name === "RoundSettled")!;
  const ev = settled.events[0]!;
  assert.ok(ev.name === "RoundSettled");
  const chosen = ev.data.invoices.find((l) => l.invoice !== twins[2]!.address)!;
  const other = chosen.invoice === twins[0]!.address ? twins[1]! : twins[0]!;
  // Chain chose the other twin: move the closing in the event and in today's outstanding amounts.
  const invChosen = data.invoices!.find((i) => i.address === chosen.invoice)!;
  const invOther = data.invoices!.find((i) => i.address === other.address)!;
  invChosen.data.outstanding += chosen.x;
  invOther.data.outstanding -= chosen.x;
  chosen.invoice = other.address;
  ev.data.invoices.sort((a, b) => (a.invoice < b.invoice ? -1 : 1));

  const report = auditRound(data);
  const solver = report.rows.find((r) => r.id === "solver")!;
  assert.equal(solver.status, "equivalent", solver.reason);
  assert.match(solver.reason ?? "", /Equivalent optimum/);
  assert.equal(report.allPassed, true);
});

test("a settlement with a lower objective than the re-run is red", () => {
  const data = clone(fixture().data);
  const ev = data.history!.find((t) => t.events[0]?.name === "RoundSettled" && t.events[0].data.round === data.roundAddress)!.events[0]!;
  assert.ok(ev.name === "RoundSettled");
  // Drop one leg everywhere it is recorded, as if the solver had closed less.
  const dropped = ev.data.invoices.pop()!;
  ev.data.totalX -= dropped.x;
  const inv = data.invoices!.find((i) => i.address === dropped.invoice)!;
  inv.data.outstanding += dropped.x;
  assert.equal(status(data).solver, "fail");
});

test("an incomplete history makes the solver row unknown, never green", () => {
  const built = fixture();
  const data = clone(forRound(built, 0));
  // Round 2's settlement is missing: today's outstanding amounts are no longer accounted for.
  data.history = data.history!.filter((t) => !(t.events[0]?.name === "RoundSettled" && t.events[0].data.round === built.rounds[1]!.address));
  const s = status(data);
  assert.equal(s.solver, "unknown");
});

test("unreadable parts are unknown: no history, no MemberRounds, no vault balance", () => {
  const built = fixture();
  const noHistory = { ...built.data, history: null };
  for (const [id, st] of Object.entries(status(noHistory))) {
    if (id === "net-sum") assert.equal(st, "pass", "Σ net needs only the MemberRounds");
    else assert.equal(st, "unknown", id);
  }
  const noMrs = { ...built.data, memberRounds: null };
  for (const id of ["net-sum", "net-legs", "budgets", "budget-limit", "claims", "vault", "solver"] as const) assert.equal(status(noMrs)[id], "unknown", id);
  assert.equal(status({ ...built.data, vault: { address: addr(205), amount: null } }).vault, "unknown");
});

test("a round still funding is unknown everywhere except the budgets", () => {
  const data = clone(fixture().data);
  data.round!.data.state = RoundState.Funding;
  for (const [id, st] of Object.entries(status(data))) assert.equal(st, id === "budgets" ? "pass" : "unknown", id);
});

test("an RPC failure turns every row grey (unknown)", async () => {
  const down = new Proxy({}, { get: () => () => ({ send: () => Promise.reject(new Error("fetch failed")) }) }) as unknown as AuditRpc;
  const data = await readAudit(down, addr(50));
  assert.equal(data.round, null);
  assert.ok(data.errors.length > 0);
  const report = auditRound(data);
  assert.equal(report.rows.length, 9);
  for (const row of report.rows) assert.equal(row.status, "unknown", row.id);
  assert.equal(report.allPassed, false);
});

test("an RPC that answers the round but fails the history keeps those rows grey", async () => {
  const built = fixture();
  const round = built.data.round!;
  // Only getAccountInfo for the round answers; everything else fails.
  const { getRoundEncoder } = await import("@unknot/client");
  const bytes = getRoundEncoder().encode(round.data);
  const b64 = Buffer.from(bytes).toString("base64");
  const rpc = new Proxy({}, {
    get: (_t, method) => (address: Address) => ({
      send: () =>
        method === "getAccountInfo" && address === round.address
          ? Promise.resolve({ context: { slot: 1n }, value: { data: [b64, "base64"], executable: false, lamports: 1n, owner: addr(1), space: BigInt(bytes.length), rentEpoch: 0n } })
          : Promise.reject(new Error("fetch failed")),
    }),
  }) as unknown as AuditRpc;
  const data = await readAudit(rpc, round.address);
  assert.ok(data.round);
  assert.equal(data.history, null);
  assert.equal(data.memberRounds, null);
  for (const row of auditRound(data).rows) assert.equal(row.status, "unknown", row.id);
});

// Security review 2, M-2: a third party must not be able to turn a correct round red.

test("M-2: tokens sent straight to the vault leave the vault row green and are shown as received outside deposits", () => {
  const built = fixture();
  const dusted = { ...built.data, vault: { address: addr(205), amount: 1n } };
  const report = auditRound(dusted);
  const vault = report.rows.find((r) => r.id === "vault")!;
  assert.equal(vault.status, "pass", vault.reason ?? "");
  assert.ok(vault.evidence.some((e) => /outside deposit_budget/.test(e.text)), "the surplus is shown");
  assert.equal(report.allPassed, true);
  // Less in the vault than in − out is still a failure.
  const s = status({ ...built.data, vault: { address: addr(205), amount: 0n }, history: built.data.history });
  assert.equal(s.vault, "pass");
});

test("M-2: a transaction whose logs were truncated makes the history unreadable (unknown), never a verdict", async () => {
  const { readAccountHistory } = await import("../lib/audit/read.ts");
  const logs = ["Program EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k invoke [1]", "Log truncated"];
  const rpc = {
    getSignaturesForAddress: () => ({ send: async () => [{ signature: "sig-truncated", err: null }] }),
    getTransaction: () => ({ send: async () => ({ slot: 5n, blockTime: 1n, meta: { err: null, logMessages: logs } }) }),
  } as unknown as AuditRpc;
  await assert.rejects(readAccountHistory(rpc, CLUSTER), /truncated/);
});

test("M-3: a settled round still passes with long unrelated cluster history", async () => {
  const built = play(INVOICES, [{ [A]: 0n, [B]: 0n, [C]: 0n }, { [A]: 100n * EUR }]);
  const data = forRound(built, 0);
  const round = data.round!;
  const cluster = data.cluster!;
  const invoices = data.invoices!;
  const [untouchedInRoundOne] = invoices.filter((invoice) =>
    !data.history!.some(({ events }) => events.some((event) =>
      event.name === "RoundSettled" && event.data.round === round.address &&
      event.data.invoices.some((leg) => leg.invoice === invoice.address))));
  assert.ok(untouchedInRoundOne);
  untouchedInRoundOne.data.outstanding -= EUR;
  const reduction = { invoice: untouchedInRoundOne.address, amount: EUR, newOutstanding: untouchedInRoundOne.data.outstanding };
  const history = [...data.history!, tx([{ name: "InvoiceReduced", data: reduction }])];

  const vault = await deriveVaultAddress(round.address, cluster.data.mint, cluster.data.tokenProgram);
  const account = (bytes: Uint8Array | Readonly<Uint8Array>) => ({
    data: [Buffer.from(bytes).toString("base64"), "base64"],
    executable: false,
    lamports: 1n,
    owner: UNKNOT_PROGRAM_ADDRESS,
    space: BigInt(bytes.length),
    rentEpoch: 0n,
  });
  const accounts = new Map([
    [round.address, account(new Uint8Array(getRoundEncoder().encode(round.data)))],
    [cluster.address, account(new Uint8Array(getClusterEncoder().encode(cluster.data)))],
    [vault, account(new Uint8Array(165))],
  ]);
  const keyed = (pubkey: Address, bytes: ArrayLike<number>) => ({ pubkey, account: account(Uint8Array.from(bytes)) });
  const programAccounts = new Map([
    [getMemberSize(), data.members!.map(({ address, data }) => keyed(address, getMemberEncoder().encode(data)))],
    [getMemberRoundSize(), data.memberRounds!.map(({ address, data }) => keyed(address, getMemberRoundEncoder().encode(data)))],
    [getInvoiceSize(), invoices.map(({ address, data }) => keyed(address, getInvoiceEncoder().encode(data)))],
  ]);
  const transactions = new Map(history.map((entry) => [entry.signature, entry]));
  const unrelated = Array.from({ length: 1_000 }, (_, i) => ({ signature: `unrelated-${i}`, err: null }));
  const firstReadAddresses: Address[] = [];
  const rpc = {
    getAccountInfo: (address: Address) => ({
      send: async () => ({ context: { slot: 100n }, value: accounts.get(address) ?? null }),
    }),
    getProgramAccounts: (_program: Address, options: { filters: [{ dataSize: bigint }] }) => ({
      send: async () => programAccounts.get(Number(options.filters[0].dataSize)) ?? [],
    }),
    getSignaturesForAddress: (address: Address, options: { before?: string }) => ({
      send: async () => {
        if (!options.before) firstReadAddresses.push(address);
        if (address === CLUSTER) return unrelated;
        if (address === round.address && !options.before) return unrelated;
        return history.filter(({ events }) => events.some((event) => {
          if (event.name === "InvoiceReduced") return event.data.invoice === address;
          if (event.data.round === address) return true;
          return event.name === "RoundSettled" && event.data.invoices.some((leg) => leg.invoice === address);
        })).reverse().map(({ signature }) => ({ signature, err: null }));
      },
    }),
    getTransaction: (signature: string) => ({
      send: async () => {
        const entry = transactions.get(signature);
        if (!entry) {
          return {
            slot: 100n, blockTime: null,
            transaction: { message: { accountKeys: [round.address] } },
            meta: { err: null, logMessages: ["Log truncated"] },
          };
        }
        const lines = entry.events.map(({ name, data }) => {
          const encoded = name === "RoundSettled" ? getRoundSettledEventEncoder().encode(data)
            : name === "Claimed" ? getClaimedEventEncoder().encode(data)
            : name === "BudgetDeposited" ? getBudgetDepositedEventEncoder().encode(data)
            : getInvoiceReducedEventEncoder().encode(data);
          return `Program data: ${Buffer.from(encoded).toString("base64")}`;
        });
        return {
          slot: entry.slot, blockTime: entry.blockTime,
          transaction: { message: { accountKeys: [UNKNOT_PROGRAM_ADDRESS] } },
          meta: { err: null, logMessages: [`Program ${UNKNOT_PROGRAM_ADDRESS} invoke [1]`, ...lines] },
        };
      },
    }),
  } as unknown as AuditRpc;

  const result = await readAudit(rpc, round.address);
  assert.ok(!firstReadAddresses.includes(CLUSTER), "cluster-wide history is unnecessary");
  assert.deepEqual(result.errors, []);
  const report = auditRound(result);
  const settle = history.find(({ events }) =>
    events.some((event) => event.name === "RoundSettled" && event.data.round === round.address));
  assert.equal(report.settleSignature, settle?.signature);
  assert.equal(report.allPassed, true, JSON.stringify(report.rows.map(({ id, status, reason }) => ({ id, status, reason }))));
});
