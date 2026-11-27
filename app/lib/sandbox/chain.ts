// Reads the sandbox cluster from chain through the /api/rpc proxy: the chain clock (Clock sysvar),
// the Cluster, its Members and Invoices, and the latest Round with its MemberRounds.

import {
  createSolanaRpc,
  getBase64Encoder,
  type Address,
  type Rpc,
  type SolanaRpcApi,
} from "@solana/kit";
import {
  deriveRoundPda,
  fetchInvoices,
  fetchMaybeRound,
  fetchMemberRounds,
  fetchMembers,
  getClusterDecoder,
  type Cluster,
  type Invoice,
  type Keyed,
  type Member,
  type MemberRound,
  type Round,
} from "@unknot/client";

export const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111" as Address;
/** unix_timestamp (i64) in the serialized Clock: slot, epoch_start_timestamp, epoch, leader_schedule_epoch come first. */
const CLOCK_TIMESTAMP_OFFSET = 32;

export type BrowserRpc = Rpc<SolanaRpcApi>;

/** The browser never sees the RPC URL; it reads through the server's read-only proxy. */
export function browserRpc(): BrowserRpc {
  return createSolanaRpc(`${location.origin}/api/rpc`);
}

export interface ChainView {
  clusterAddress: Address;
  /** Unix seconds from the Clock sysvar at the time of the read. */
  chainTime: number;
  /** performance.now() when the read finished; the clock runs from here until the next read. */
  readAt: number;
  cluster: Keyed<Cluster>;
  members: Keyed<Member>[];
  invoices: Keyed<Invoice>[];
  /** The active round, or the latest one when none is active; null before the first round. */
  round: Keyed<Round> | null;
  memberRounds: Keyed<MemberRound>[];
}

/** Chain time now: the last read plus the time that passed since. */
export function chainNow(view: Pick<ChainView, "chainTime" | "readAt"> | null, perfNow: number = performance.now()): number | null {
  return view ? view.chainTime + Math.floor((perfNow - view.readAt) / 1000) : null;
}

export class ClusterNotFound extends Error {}

/**
 * One poll. `prev` lets us skip re-reading the (rarely changing) member list; pass `refreshMembers`
 * to force it. About 3 requests per poll, 5 while a round exists.
 */
export async function readChain(
  rpc: BrowserRpc,
  clusterAddress: Address,
  prev: ChainView | null,
  refreshMembers = false,
): Promise<ChainView> {
  const { value } = await rpc
    .getMultipleAccounts([CLOCK_SYSVAR, clusterAddress], { encoding: "base64", commitment: "confirmed" })
    .send();
  const [clock, clusterAccount] = value;
  if (!clock) throw new Error("clock sysvar unreadable");
  if (!clusterAccount) throw new ClusterNotFound(`cluster ${clusterAddress} does not exist on this chain`);
  const b64 = getBase64Encoder();
  const clockBytes = new Uint8Array(b64.encode(clock.data[0]));
  const chainTime = Number(new DataView(clockBytes.buffer, clockBytes.byteOffset).getBigInt64(CLOCK_TIMESTAMP_OFFSET, true));
  const cluster = getClusterDecoder().decode(new Uint8Array(b64.encode(clusterAccount.data[0])));

  const roundId = cluster.activeRound !== 0n ? cluster.activeRound : cluster.roundCounter;
  const roundAddress = roundId > 0n ? (await deriveRoundPda(clusterAddress, roundId))[0] : null;

  const needMembers = refreshMembers || !prev || prev.members.length === 0;
  const [members, invoices, round, memberRounds] = await Promise.all([
    needMembers ? fetchMembers(rpc, clusterAddress) : Promise.resolve(prev.members),
    fetchInvoices(rpc, clusterAddress),
    roundAddress ? fetchMaybeRound(rpc, roundAddress, { commitment: "confirmed" }) : Promise.resolve(null),
    roundAddress ? fetchMemberRounds(rpc, roundAddress) : Promise.resolve([]),
  ]);
  return {
    clusterAddress,
    chainTime,
    readAt: performance.now(),
    cluster: { address: clusterAddress, data: cluster },
    members,
    invoices,
    round: round && round.exists && roundAddress ? { address: roundAddress, data: round.data } : null,
    memberRounds,
  };
}
