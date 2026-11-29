// Development-only. Plays the demo through a small model of the program, so the fixture screens read realistic chain
// state: the demo manifest (packages/ubl/fixtures/demo, served from public/demo-ubl) gives the companies and invoices,
// the app's own solver (planSettlement) decides every settlement, and the Codama encoders write every account and
// event. No figure is typed in here: budgets are 10 % of what each member still owes (SPEC, round 2).

import {
  createKeyPairSignerFromPrivateKeyBytes,
  getAddressDecoder,
  getAddressEncoder,
  getBase58Decoder,
  getBase64Decoder,
  type Address,
} from "@solana/kit";
import {
  deriveInvoicePda,
  deriveMemberPda,
  deriveMemberRoundPda,
  deriveRoundPda,
  deriveVaultAddress,
  getBudgetDepositedEventEncoder,
  getClaimedEventEncoder,
  getClusterEncoder,
  getInvoiceEncoder,
  getMemberEncoder,
  getMemberRoundEncoder,
  getRoundEncoder,
  getRoundSettledEventEncoder,
  InvoiceStatus,
  MemberStatus,
  planSettlement,
  RoundState,
  SANDBOX_ROLES,
  TOKEN_PROGRAM_ADDRESS,
  UNKNOT_PROGRAM_ADDRESS,
  type Cluster,
  type Invoice,
  type Keyed,
  type Member,
  type MemberRound,
  type Round,
  type SandboxRole,
  type SandboxState,
} from "@unknot/client";
import type { FixtureStage } from "./gate.ts";

export const UNITS_PER_EUR = 1_000_000n;
const CENT = 10_000n;
/** Sandbox clusters use short windows (SPEC "Teknik notlar"). */
const ELIGIBILITY_DELAY_S = 15n;
const MIN_WINDOW_S = 15n;
const FUNDING_S = 25n;
const SETTLE_WINDOW_S = 600n;

export interface Manifest {
  today: string;
  companies: { id: SandboxRole; name: string; vat: string }[];
  invoices: { id: number; invoiceNo: string; dueTs: string; seller: SandboxRole; buyer: SandboxRole; amountEur: number; invKey: string; ublHash: string }[];
}

export interface FixtureTx {
  signature: string;
  slot: number;
  blockTime: number;
  keys: Address[];
  logs: string[];
  /** For the browser notes (lib/sandbox/meta.ts): what kind of transaction this browser would have sent. */
  note: { kind: "cluster" | "member" | "invoice" | "open" | "deposit" | "settle" | "claim"; ref: string } | null;
}

export interface FixtureAccount {
  owner: Address;
  data: Uint8Array;
}

export interface FixtureLedger {
  /** Chain time at which the stage is shown (unix seconds); the clock runs on from it. */
  now: number;
  accounts: Map<Address, FixtureAccount>;
  txs: FixtureTx[];
  /** The browser notes the demo would have written: invoice numbers by address. */
  invoiceNumbers: Record<string, string>;
  cluster: Address;
  rounds: Address[];
}

export interface FixtureWorld {
  state: SandboxState & { cluster: Address };
  token: string;
  relayer: Address;
  mint: Address;
  stage(stage: FixtureStage): FixtureLedger;
}

/** A fixed 32-byte value from a label, so the fixture addresses and keys are the same on every load. */
function bytesOf(label: string): Uint8Array {
  // FNV-1a over the whole label, then an xorshift stream: labels that share a prefix still differ from the first byte.
  let h = 2166136261;
  for (let i = 0; i < label.length; i++) h = Math.imul(h ^ label.charCodeAt(i), 16777619) >>> 0;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    h >>>= 0;
    out[i] = h & 0xff;
  }
  return out;
}

const hexOf = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
const addressOf = (label: string) => getAddressDecoder().decode(bytesOf(label));
const fixed = (text: string, size: number) => {
  const out = new Uint8Array(size);
  out.set(new TextEncoder().encode(text).slice(0, size));
  return out;
};

/** The stored sandbox of the fixture browser; synchronous, so it can be written before React reads it. */
export function fixtureSandboxState(): SandboxState & { cluster: Address } {
  const members = {} as SandboxState["members"];
  for (const role of SANDBOX_ROLES) members[role] = { admin: hexOf(bytesOf(`admin:${role}`)), ops: hexOf(bytesOf(`ops:${role}`)) };
  return { version: 1, cluster: addressOf("fixture:cluster"), members };
}

export const FIXTURE_TOKEN = "fixture-token";

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

/** SPL token account layout: mint (0..32), owner (32..64), amount (64..72), …, state (108). */
function tokenAccount(mint: Address, owner: Address, amount: bigint): Uint8Array {
  const data = new Uint8Array(165);
  data.set(getAddressEncoder().encode(mint), 0);
  data.set(getAddressEncoder().encode(owner), 32);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  data[108] = 1; // initialized
  return data;
}

/** Builds the demo world once; `stage()` replays the timeline up to the requested point. */
export async function buildWorld(manifest: Manifest): Promise<FixtureWorld> {
  const state = fixtureSandboxState();
  const cluster = state.cluster;
  const relayer = addressOf("fixture:relayer");
  const mint = addressOf("fixture:mint");
  const operator = addressOf("fixture:operator");
  const solver = addressOf("fixture:solver");
  // Chain time: the manifest's "today", 10:00 UTC. Round 1 opens at T1, round 2 at T2.
  const T0 = BigInt(Date.parse(`${manifest.today}T10:00:00Z`) / 1000);
  const T1 = T0;
  const T2 = T0 + 300n;

  const signers = await Promise.all(
    SANDBOX_ROLES.map(async (role) => ({
      role,
      admin: (await createKeyPairSignerFromPrivateKeyBytes(fromHex(state.members[role].admin))).address,
      ops: (await createKeyPairSignerFromPrivateKeyBytes(fromHex(state.members[role].ops))).address,
    })),
  );
  const companies = new Map(manifest.companies.map((c) => [c.id, c]));
  const members: Keyed<Member>[] = [];
  for (const s of signers) {
    const company = companies.get(s.role)!;
    const vat = company.vat.toUpperCase();
    const vatHash = await sha256(new TextEncoder().encode(vat));
    const [address] = await deriveMemberPda(cluster, vatHash);
    members.push({
      address,
      data: {
        discriminator: new Uint8Array(8),
        cluster,
        vatHash,
        name: fixed(company.name, 32),
        vat: fixed(vat, 16),
        admin: s.admin,
        opsKey: s.ops,
        payoutOwner: s.admin,
        status: MemberStatus.Active,
        bump: 255,
      } as Member,
    });
  }
  const memberOf = new Map(signers.map((s, i) => [s.role, members[i]!]));

  const invoiceRows = await Promise.all(
    manifest.invoices.map(async (inv) => {
      const seller = memberOf.get(inv.seller)!.address;
      const [address] = await deriveInvoicePda(cluster, seller, fromHex(inv.invKey));
      return { inv, address, seller, debtor: memberOf.get(inv.buyer)!.address };
    }),
  );
  const roundAddresses = [(await deriveRoundPda(cluster, 1n))[0], (await deriveRoundPda(cluster, 2n))[0]];
  const mrAddresses = await Promise.all(
    roundAddresses.map((round) => Promise.all(members.map(async (m) => (await deriveMemberRoundPda(round, m.address))[0]))),
  );
  const vaults = await Promise.all(roundAddresses.map((round) => deriveVaultAddress(round, mint, TOKEN_PROGRAM_ADDRESS)));

  const order: FixtureStage[] = [
    "none",
    "cluster-upload",
    "cluster",
    "round1-closed",
    "round1-settled",
    "round2-funding",
    "round2-closed",
    "round2-settled",
    "round2-claimed",
  ];

  function stage(target: FixtureStage): FixtureLedger {
    const upTo = order.indexOf(target);
    const reached = (s: FixtureStage) => order.indexOf(s) <= upTo;
    const accounts = new Map<Address, FixtureAccount>();
    const txs: FixtureTx[] = [];
    const invoiceNumbers: Record<string, string> = {};
    let slot = 412_000_000;
    let sigN = 0;
    const b58 = getBase58Decoder();
    const b64 = getBase64Decoder();
    const tx = (time: bigint, keys: Address[], instruction: string, events: Uint8Array[], note: FixtureTx["note"]) => {
      const sig = new Uint8Array(64);
      sig.set(bytesOf(`sig:${sigN}`), 0);
      sig.set(bytesOf(`sig2:${sigN++}`), 32);
      slot += 3;
      txs.push({
        signature: b58.decode(sig),
        slot,
        blockTime: Number(time),
        keys: [relayer, ...keys, UNKNOT_PROGRAM_ADDRESS],
        logs: [
          `Program ${UNKNOT_PROGRAM_ADDRESS} invoke [1]`,
          `Program log: Instruction: ${instruction}`,
          ...events.map((e) => `Program data: ${b64.decode(e)}`),
          `Program ${UNKNOT_PROGRAM_ADDRESS} consumed 41210 of 1400000 compute units`,
          `Program ${UNKNOT_PROGRAM_ADDRESS} success`,
        ],
        note,
      });
    };

    const clusterData: Cluster = {
      discriminator: new Uint8Array(8),
      operator,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      eligibilityDelayS: ELIGIBILITY_DELAY_S,
      minWindowS: MIN_WINDOW_S,
      roundCounter: 0n,
      activeRound: 0n,
      bump: 255,
    } as Cluster;
    const invoices = new Map<Address, Invoice>();
    const rounds: Keyed<Round>[] = [];
    const memberRounds = new Map<Address, Keyed<MemberRound>>();
    const vaultBalance = new Map<Address, bigint>();
    let now = T0 - 900n;

    if (upTo > 0) {
      tx(T0 - 900n, [cluster], "InitCluster", [], { kind: "cluster", ref: cluster });
      for (const m of members) tx(T0 - 890n, [cluster, m.address], "AddMember", [], { kind: "member", ref: m.address });
      invoiceRows.forEach(({ inv, address, seller, debtor }, i) => {
        const last = i === invoiceRows.length - 1;
        if (last && !reached("cluster")) return;
        const created = last ? T0 - 140n : T0 - 860n + BigInt(i) * 6n;
        const amount = BigInt(inv.amountEur) * UNITS_PER_EUR;
        invoices.set(address, {
          discriminator: new Uint8Array(8),
          cluster,
          invKey: fromHex(inv.invKey),
          seller,
          debtor,
          amount,
          outstanding: amount,
          dueTs: BigInt(inv.dueTs),
          ublHash: fromHex(inv.ublHash),
          status: InvoiceStatus.Accepted,
          acceptedAt: created + 4n,
          bump: 255,
        } as Invoice);
        invoiceNumbers[address] = inv.invoiceNo;
        tx(created, [cluster, address, seller], "CreateInvoice", [], { kind: "invoice", ref: address });
        tx(created + 4n, [cluster, address, debtor], "AcceptInvoice", [], null);
      });
      now = reached("cluster") ? T0 - 5n : T0 - 200n;
    }

    const runRound = (index: 0 | 1, opensAt: bigint, budgetShare: bigint) => {
      const id = BigInt(index + 1);
      const address = roundAddresses[index]!;
      const vault = vaultAddressOf(index);
      clusterData.roundCounter = id;
      clusterData.activeRound = id;
      const round: Round = {
        discriminator: new Uint8Array(8),
        cluster,
        id,
        state: RoundState.Funding,
        solver,
        cutoffTs: opensAt,
        fundingDeadline: opensAt + FUNDING_S,
        settleDeadline: opensAt + FUNDING_S + SETTLE_WINDOW_S,
        totalBudget: 0n,
        totalX: 0n,
        bump: 255,
      } as Round;
      rounds.push({ address, data: round });
      tx(opensAt, [cluster, address], "OpenRound", [], { kind: "open", ref: address });
      vaultBalance.set(vault, 0n);
      members.forEach((m, i) => {
        // Budget: a share of what the member still owes, whole cents (SPEC round 2: 10 %).
        const owes = [...invoices.values()].filter((inv) => inv.debtor === m.address).reduce((s, inv) => s + inv.outstanding, 0n);
        const budget = ((owes * budgetShare) / 100n / CENT) * CENT;
        const mrAddress = mrAddresses[index]![i]!;
        memberRounds.set(mrAddress, { address: mrAddress, data: { discriminator: new Uint8Array(8), round: address, member: m.address, budget, net: 0n, claimed: false, bump: 255 } as MemberRound });
        round.totalBudget += budget;
        vaultBalance.set(vault, (vaultBalance.get(vault) ?? 0n) + budget);
        const event = getBudgetDepositedEventEncoder().encode({ round: address, member: m.address, amount: budget, budget });
        tx(opensAt + 3n + BigInt(i), [cluster, address, mrAddress, m.address, vault], "DepositBudget", [new Uint8Array(event)], { kind: "deposit", ref: mrAddress });
      });
      return { id, address, round, vault };
    };

    const settleRound = (r: ReturnType<typeof runRound>, at: bigint) => {
      const keyed = (map: Map<Address, Invoice>) => [...map].map(([address, data]) => ({ address, data }));
      const plan = planSettlement({
        round: { address: r.address, data: r.round },
        cluster: { address: cluster, data: clusterData },
        memberRounds: [...memberRounds.values()].filter((mr) => mr.data.round === r.address),
        invoices: keyed(invoices),
      });
      const settled = plan.result.fills.map((f) => {
        const inv = invoices.get(f.invoice as Address)!;
        const prev = inv.outstanding;
        inv.outstanding = prev - f.x;
        return { invoice: f.invoice as Address, x: f.x, prevOutstanding: prev };
      });
      for (const mr of memberRounds.values()) {
        if (mr.data.round === r.address) mr.data.net = plan.result.nets[mr.data.member] ?? 0n;
      }
      r.round.state = RoundState.Settled;
      r.round.totalX = plan.result.closed;
      clusterData.activeRound = 0n;
      const event = getRoundSettledEventEncoder().encode({ round: r.address, invoices: settled, totalX: plan.result.closed });
      tx(at, [cluster, r.address, ...settled.map((s) => s.invoice), r.vault], "SettleRound", [new Uint8Array(event)], { kind: "settle", ref: r.address });
    };

    const claimRound = (r: ReturnType<typeof runRound>, at: bigint) => {
      let i = 0;
      for (const mr of memberRounds.values()) {
        if (mr.data.round !== r.address) continue;
        const amount = mr.data.budget + mr.data.net;
        mr.data.claimed = true;
        vaultBalance.set(r.vault, (vaultBalance.get(r.vault) ?? 0n) - amount);
        const event = getClaimedEventEncoder().encode({ round: r.address, member: mr.data.member, amount });
        tx(at + BigInt(i++), [r.address, mr.address, mr.data.member, r.vault], "Claim", [new Uint8Array(event)], { kind: "claim", ref: mr.address });
      }
    };

    function vaultAddressOf(index: 0 | 1) {
      return vaults[index]!;
    }

    if (reached("round1-closed")) {
      const r1 = runRound(0, T1, 0n);
      now = T1 + FUNDING_S + 5n;
      if (reached("round1-settled")) {
        settleRound(r1, T1 + FUNDING_S + 8n);
        now = T1 + FUNDING_S + 14n;
      }
      if (reached("round2-funding")) {
        claimRound(r1, T1 + FUNDING_S + 20n);
        const r2 = runRound(1, T2, 10n);
        now = T2 + 8n;
        if (reached("round2-closed")) now = T2 + FUNDING_S + 5n;
        if (reached("round2-settled")) {
          settleRound(r2, T2 + FUNDING_S + 8n);
          now = T2 + FUNDING_S + 14n;
        }
        if (reached("round2-claimed")) {
          claimRound(r2, T2 + FUNDING_S + 30n);
          now = T2 + FUNDING_S + 40n;
        }
      }
    }

    if (upTo > 0) {
      accounts.set(cluster, { owner: UNKNOT_PROGRAM_ADDRESS, data: new Uint8Array(getClusterEncoder().encode(clusterData)) });
      for (const m of members) accounts.set(m.address, { owner: UNKNOT_PROGRAM_ADDRESS, data: new Uint8Array(getMemberEncoder().encode(m.data)) });
      for (const [address, inv] of invoices) accounts.set(address, { owner: UNKNOT_PROGRAM_ADDRESS, data: new Uint8Array(getInvoiceEncoder().encode(inv)) });
      for (const r of rounds) accounts.set(r.address, { owner: UNKNOT_PROGRAM_ADDRESS, data: new Uint8Array(getRoundEncoder().encode(r.data)) });
      for (const mr of memberRounds.values()) accounts.set(mr.address, { owner: UNKNOT_PROGRAM_ADDRESS, data: new Uint8Array(getMemberRoundEncoder().encode(mr.data)) });
      for (const [vault, amount] of vaultBalance) accounts.set(vault, { owner: TOKEN_PROGRAM_ADDRESS, data: tokenAccount(mint, rounds[vaults.indexOf(vault)]?.address ?? vault, amount) });
    }
    return { now: Number(now), accounts, txs, invoiceNumbers, cluster, rounds: rounds.map((r) => r.address) };
  }

  return { state, token: FIXTURE_TOKEN, relayer, mint, stage };
}
