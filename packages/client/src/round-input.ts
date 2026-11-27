// The solver input of a round, built from chain accounts (plan section 6c).
//
// The server's settle (/api/solver/settle) and the verify page call the same
// `buildSolverInput`, so both reach the same result from the same accounts.
// `fetchRoundSnapshot` reads the accounts of a round that is still in Funding:
// outstanding amounts cannot change between the cutoff and settle_round (no
// reduce while a round is active), so today's values are the round's values.
// Rebuilding the input of an already settled round (adding back later x
// values from RoundSettled events) is the verify page's job and not done here.

import {
  getBase58Decoder,
  getBase64Encoder,
  getAddressEncoder,
  type Address,
  type Base58EncodedBytes,
  type GetAccountInfoApi,
  type GetProgramAccountsApi,
  type GetMultipleAccountsApi,
  type Rpc,
} from "@solana/kit";
import type { SolverInput, SolverInvoice } from "@unknot/solver";
import {
  fetchCluster,
  fetchRound,
  getInvoiceDecoder,
  getInvoiceSize,
  getMemberRoundDecoder,
  getMemberRoundSize,
  INVOICE_DISCRIMINATOR,
  InvoiceStatus,
  MEMBER_ROUND_DISCRIMINATOR,
  UNKNOT_PROGRAM_ADDRESS,
  type Cluster,
  type Round,
} from "./generated/index.ts";

const SECONDS_PER_DAY = 86_400n;

/** Solver settings shared by the server's settle and the verify page (plan 6c). */
export const SOLVER_OPTIONS = { maxInvoices: 6, limitMode: "oldest-first" } as const;

export interface SnapshotMemberRound {
  address: Address;
  member: Address;
  budget: bigint;
}

export interface SnapshotInvoice {
  address: Address;
  seller: Address;
  debtor: Address;
  outstanding: bigint;
  dueTs: bigint;
  acceptedAt: bigint;
  status: InvoiceStatus;
}

/** What `buildSolverInput` needs: the round's cutoff, the cluster's delay, its MemberRounds and invoices. */
export interface RoundSnapshot {
  round: Address;
  cutoffTs: bigint;
  eligibilityDelayS: bigint;
  memberRounds: SnapshotMemberRound[];
  invoices: SnapshotInvoice[];
}

export interface BuiltSolverInput {
  input: SolverInput;
  /** Member address -> its MemberRound in this round (for toSettleArgs). */
  memberRoundOf: (member: string) => Address;
}

/**
 * The invoices settle_round would accept at this round's cutoff (the same
 * checks as plan 1.4 step 4), with whole days overdue at the cutoff, and the
 * budgets of the members that have a MemberRound.
 */
export function buildSolverInput(snapshot: RoundSnapshot): BuiltSolverInput {
  const { cutoffTs, eligibilityDelayS } = snapshot;
  const mrOf = new Map<string, Address>();
  const budgets: Record<string, bigint> = {};
  for (const mr of snapshot.memberRounds) {
    if (mrOf.has(mr.member)) throw new Error(`two MemberRounds for member ${mr.member}`);
    mrOf.set(mr.member, mr.address);
    budgets[mr.member] = mr.budget;
  }
  const invoices: SolverInvoice[] = snapshot.invoices
    .filter(
      (inv) =>
        inv.status === InvoiceStatus.Accepted &&
        inv.acceptedAt + eligibilityDelayS <= cutoffTs &&
        inv.dueTs <= cutoffTs &&
        inv.outstanding > 0n &&
        mrOf.has(inv.debtor) &&
        mrOf.has(inv.seller),
    )
    .map((inv) => ({
      address: inv.address,
      debtor: inv.debtor,
      seller: inv.seller,
      outstanding: inv.outstanding,
      // due_ts <= cutoff, so the quotient is >= 0 and bigint division is floor.
      daysOverdue: Number((cutoffTs - inv.dueTs) / SECONDS_PER_DAY),
    }));
  return {
    input: { members: [...mrOf.keys()], invoices, budgets, ...SOLVER_OPTIONS },
    memberRoundOf: (member) => {
      const mr = mrOf.get(member);
      if (!mr) throw new Error(`member ${member} has no MemberRound in this round`);
      return mr;
    },
  };
}

type SnapshotRpc = Rpc<GetAccountInfoApi & GetMultipleAccountsApi & GetProgramAccountsApi>;

export interface FetchedRound {
  snapshot: RoundSnapshot;
  round: Round;
  cluster: Cluster;
  clusterAddress: Address;
}

const base64 = getBase64Encoder();
const addressBytes = getAddressEncoder();
const base58 = getBase58Decoder();

function startsWith(data: Uint8Array, prefix: Uint8Array | ReadonlyArray<number> | ArrayLike<number>): boolean {
  const p = Array.from(prefix as ArrayLike<number>);
  return p.every((b, i) => data[i] === b);
}

async function programAccountsAt(
  rpc: SnapshotRpc,
  dataSize: number,
  backReference: Address,
  programAddress: Address,
): Promise<{ address: Address; data: Uint8Array }[]> {
  const accounts = await rpc
    .getProgramAccounts(programAddress, {
      encoding: "base64",
      filters: [
        { dataSize: BigInt(dataSize) },
        {
          memcmp: {
            offset: 8n,
            bytes: base58.decode(addressBytes.encode(backReference)) as Base58EncodedBytes,
            encoding: "base58",
          },
        },
      ],
    })
    .send();
  return accounts.map((a) => ({
    address: a.pubkey,
    data: new Uint8Array(base64.encode(a.account.data[0])),
  }));
}

/**
 * Reads a round, its cluster, its MemberRounds (dataSize 98, round at offset 8)
 * and the cluster's invoices (dataSize 202, cluster at offset 8).
 */
export async function fetchRoundSnapshot(
  rpc: SnapshotRpc,
  roundAddress: Address,
  programAddress: Address = UNKNOT_PROGRAM_ADDRESS,
): Promise<FetchedRound> {
  const round = await fetchRound(rpc, roundAddress);
  const cluster = await fetchCluster(rpc, round.data.cluster);
  const [mrAccounts, invAccounts] = await Promise.all([
    programAccountsAt(rpc, getMemberRoundSize(), roundAddress, programAddress),
    programAccountsAt(rpc, getInvoiceSize(), round.data.cluster, programAddress),
  ]);
  const mrDecoder = getMemberRoundDecoder();
  const invDecoder = getInvoiceDecoder();
  const memberRounds = mrAccounts
    .filter((a) => startsWith(a.data, MEMBER_ROUND_DISCRIMINATOR))
    .map((a) => ({ address: a.address, ...mrDecoder.decode(a.data) }))
    .filter((mr) => mr.round === roundAddress)
    .map((mr) => ({ address: mr.address, member: mr.member, budget: mr.budget }));
  const invoices = invAccounts
    .filter((a) => startsWith(a.data, INVOICE_DISCRIMINATOR))
    .map((a) => ({ address: a.address, ...invDecoder.decode(a.data) }))
    .filter((inv) => inv.cluster === round.data.cluster)
    .map((inv) => ({
      address: inv.address,
      seller: inv.seller,
      debtor: inv.debtor,
      outstanding: inv.outstanding,
      dueTs: inv.dueTs,
      acceptedAt: inv.acceptedAt,
      status: inv.status,
    }));
  return {
    snapshot: {
      round: roundAddress,
      cutoffTs: round.data.cutoffTs,
      eligibilityDelayS: cluster.data.eligibilityDelayS,
      memberRounds,
      invoices,
    },
    round: round.data,
    cluster: cluster.data,
    clusterAddress: round.data.cluster,
  };
}
