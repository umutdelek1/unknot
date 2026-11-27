// Solver input built from chain state (plan section 6c). The server's settle and
// the verify page call the same `buildSolverInput`, with the same solver options,
// so both reproduce the same settlement.

import {
  getBase58Decoder,
  getBase64Encoder,
  type Address,
  type Base58EncodedBytes,
  type GetProgramAccountsApi,
  type Rpc,
} from "@solana/kit";
import {
  solve,
  toSettleArgs,
  type SettleArgs,
  type SolverInput,
  type SolverInvoice,
  type SolverResult,
} from "@unknot/solver";
import {
  fetchMaybeCluster,
  fetchMaybeRound,
  getInvoiceDecoder,
  getInvoiceDiscriminatorBytes,
  getInvoiceSize,
  getMemberDecoder,
  getMemberDiscriminatorBytes,
  getMemberSize,
  getMemberRoundDecoder,
  getMemberRoundDiscriminatorBytes,
  getMemberRoundSize,
  InvoiceStatus,
  type Cluster,
  type Invoice,
  type Member,
  type MemberRound,
  type Round,
} from "./generated/index.ts";
import { UNKNOT_PROGRAM_ADDRESS } from "./generated/programs/index.ts";

/** Same options on the server and on the verify page. */
export const SOLVER_OPTIONS = { maxInvoices: 6, limitMode: "oldest-first" } as const;

const SECONDS_PER_DAY = 86_400n;

export interface Keyed<T> {
  address: Address;
  data: T;
}

export interface RoundSnapshot {
  round: Keyed<Round>;
  cluster: Keyed<Cluster>;
  /** MemberRound accounts of this round (mr.round == round). */
  memberRounds: Keyed<MemberRound>[];
  /**
   * Invoices of the cluster. `data.outstanding` must be the amount outstanding at
   * this round's settlement: live state before settle; the verify page passes the
   * reconstructed value for past rounds.
   */
  invoices: Keyed<Invoice>[];
}

/** floor((cutoff_ts − due_ts) / 86400); callers only pass invoices with due_ts ≤ cutoff. */
export function daysOverdue(cutoffTs: bigint, dueTs: bigint): number {
  const diff = cutoffTs - dueTs;
  if (diff < 0n) throw new RangeError("invoice is not due at cutoff");
  return Number(diff / SECONDS_PER_DAY);
}

/** Why an invoice is left out of a round, or null when it is eligible. */
export function ineligibility(
  inv: Invoice,
  snapshot: Pick<RoundSnapshot, "round" | "cluster">,
  participants: ReadonlySet<Address>,
): string | null {
  const cutoff = snapshot.round.data.cutoffTs;
  if (inv.cluster !== snapshot.round.data.cluster) return "other cluster";
  if (inv.status !== InvoiceStatus.Accepted) return "not accepted";
  if (inv.acceptedAt + snapshot.cluster.data.eligibilityDelayS > cutoff) return "not yet eligible";
  if (inv.dueTs > cutoff) return "not due";
  if (inv.outstanding <= 0n) return "nothing outstanding";
  if (!participants.has(inv.debtor) || !participants.has(inv.seller)) return "party not in round";
  return null;
}

export function buildSolverInput(snapshot: RoundSnapshot): SolverInput {
  const roundAddress = snapshot.round.address;
  const memberRounds = snapshot.memberRounds.filter((mr) => mr.data.round === roundAddress);
  const members = memberRounds.map((mr) => mr.data.member);
  const participants = new Set(members);
  const budgets: Record<string, bigint> = {};
  for (const mr of memberRounds) budgets[mr.data.member] = mr.data.budget;

  const invoices: SolverInvoice[] = snapshot.invoices
    .filter((inv) => ineligibility(inv.data, snapshot, participants) === null)
    .map((inv) => ({
      address: inv.address,
      debtor: inv.data.debtor,
      seller: inv.data.seller,
      outstanding: inv.data.outstanding,
      daysOverdue: daysOverdue(snapshot.round.data.cutoffTs, inv.data.dueTs),
    }));
  return { members, invoices, budgets, ...SOLVER_OPTIONS };
}

export interface SettlementPlan {
  input: SolverInput;
  result: SolverResult;
  /** remaining_accounts (MemberRounds, then invoices, each ascending) and legs. */
  args: SettleArgs;
}

/** Solves the round and lays out the settle_round arguments. */
export function planSettlement(snapshot: RoundSnapshot): SettlementPlan {
  const input = buildSolverInput(snapshot);
  const result = solve(input);
  const mrOf = new Map(snapshot.memberRounds.map((mr) => [mr.data.member, mr.address]));
  const args = toSettleArgs(result, input.invoices, (member) => {
    const mr = mrOf.get(member as Address);
    if (!mr) throw new Error(`member ${member} has no MemberRound in this round`);
    return mr;
  });
  return { input, result, args };
}

type ProgramAccountsRpc = Rpc<GetProgramAccountsApi>;

async function programAccounts<T>(
  rpc: ProgramAccountsRpc,
  discriminator: Uint8Array,
  size: number,
  backReference: Address,
  decode: (bytes: Uint8Array) => T,
): Promise<Keyed<T>[]> {
  const b58 = getBase58Decoder();
  const res = await rpc
    .getProgramAccounts(UNKNOT_PROGRAM_ADDRESS, {
      encoding: "base64",
      commitment: "confirmed",
      filters: [
        { dataSize: BigInt(size) },
        { memcmp: { offset: 0n, bytes: b58.decode(discriminator) as Base58EncodedBytes, encoding: "base58" } },
        { memcmp: { offset: 8n, bytes: backReference as unknown as Base58EncodedBytes, encoding: "base58" } },
      ],
    })
    .send();
  const b64 = getBase64Encoder();
  return res.map(({ pubkey, account }) => ({
    address: pubkey,
    data: decode(new Uint8Array(b64.encode(account.data[0]))),
  }));
}

/** Members of a cluster (Member.cluster is the first field after the discriminator). */
export function fetchMembers(rpc: ProgramAccountsRpc, cluster: Address): Promise<Keyed<Member>[]> {
  return programAccounts(rpc, new Uint8Array(getMemberDiscriminatorBytes()), getMemberSize(), cluster, (b) =>
    getMemberDecoder().decode(b),
  );
}

/** Invoices of a cluster, any status. */
export function fetchInvoices(rpc: ProgramAccountsRpc, cluster: Address): Promise<Keyed<Invoice>[]> {
  return programAccounts(rpc, new Uint8Array(getInvoiceDiscriminatorBytes()), getInvoiceSize(), cluster, (b) =>
    getInvoiceDecoder().decode(b),
  );
}

/** MemberRound accounts of one round (mr.round == round). */
export function fetchMemberRounds(rpc: ProgramAccountsRpc, round: Address): Promise<Keyed<MemberRound>[]> {
  return programAccounts(rpc, new Uint8Array(getMemberRoundDiscriminatorBytes()), getMemberRoundSize(), round, (b) =>
    getMemberRoundDecoder().decode(b),
  );
}

/** Reads the round, its cluster, its MemberRounds and the cluster's invoices (live state). */
export async function fetchRoundSnapshot(
  rpc: Parameters<typeof fetchMaybeRound>[0] & ProgramAccountsRpc,
  round: Address,
): Promise<RoundSnapshot> {
  const r = await fetchMaybeRound(rpc, round, { commitment: "confirmed" });
  if (!r.exists) throw new Error(`round ${round} does not exist`);
  const c = await fetchMaybeCluster(rpc, r.data.cluster, { commitment: "confirmed" });
  if (!c.exists) throw new Error(`cluster ${r.data.cluster} does not exist`);
  const [memberRounds, invoices] = await Promise.all([fetchMemberRounds(rpc, round), fetchInvoices(rpc, r.data.cluster)]);
  return {
    round: { address: round, data: r.data },
    cluster: { address: r.data.cluster, data: c.data },
    memberRounds,
    invoices,
  };
}
