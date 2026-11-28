// Reads the sandbox cluster from chain through the /api/rpc proxy: the chain clock (Clock sysvar),
// the Cluster, its Members and Invoices, and the latest Round with its MemberRounds.

import {
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  getBase64Encoder,
  type Address,
  type Rpc,
  type SolanaRpcApi,
} from "@solana/kit";
import {
  deriveMemberRoundPda,
  deriveRoundPda,
  fetchInvoices,
  fetchMaybeRound,
  fetchMemberRounds,
  fetchMembers,
  getClusterDecoder,
  getInvoiceDecoder,
  getInvoiceDiscriminatorBytes,
  getMemberRoundDecoder,
  getMemberRoundDiscriminatorBytes,
  getRoundDecoder,
  getRoundDiscriminatorBytes,
  UNKNOT_PROGRAM_ADDRESS,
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
export function browserRpc(origin = location.origin, scope?: AbortSignal): BrowserRpc {
  const transport = createDefaultRpcTransport({ url: `${origin}/api/rpc` });
  return createSolanaRpcFromTransport(({ payload, signal }) => {
    scope?.throwIfAborted();
    return transport({ payload, signal: scope && signal ? AbortSignal.any([scope, signal]) : (scope ?? signal) });
  });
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

/** getMultipleAccounts takes at most 100 addresses per call. */
const MAX_ACCOUNTS_PER_CALL = 100;

type RawAccount = { owner: Address; data: readonly [string, ...unknown[]] } | null;

/** Decodes one account of the unknot program: owner, discriminator, then the layout. Null when it is not that account. */
function decodeOwned<T>(account: RawAccount | undefined, discriminator: Uint8Array, decode: (bytes: Uint8Array) => T): T | null {
  if (!account || account.owner !== UNKNOT_PROGRAM_ADDRESS) return null;
  const bytes = new Uint8Array(getBase64Encoder().encode(account.data[0]));
  if (bytes.length < discriminator.length || !discriminator.every((v, i) => bytes[i] === v)) return null;
  return decode(bytes);
}

/** getMultipleAccounts for any number of addresses: one call per 100. */
async function readAccounts(rpc: BrowserRpc, addresses: readonly Address[]): Promise<RawAccount[]> {
  const out: RawAccount[] = [];
  for (let i = 0; i < addresses.length; i += MAX_ACCOUNTS_PER_CALL) {
    const { value } = await rpc.getMultipleAccounts(addresses.slice(i, i + MAX_ACCOUNTS_PER_CALL), { encoding: "base64", commitment: "confirmed" }).send();
    out.push(...(value as RawAccount[]));
  }
  return out;
}

/** MemberRound addresses are PDAs of (round, member): known without asking the chain. Memoised; the derivation is async. */
const memberRoundPdas = new Map<string, Address>();
async function memberRoundAddresses(round: Address, members: readonly Keyed<Member>[]): Promise<Address[]> {
  return Promise.all(
    members.map(async (m) => {
      const key = `${round}:${m.address}`;
      let a = memberRoundPdas.get(key);
      if (!a) {
        a = (await deriveMemberRoundPda(round, m.address))[0];
        memberRoundPdas.set(key, a);
      }
      return a;
    }),
  );
}

/** The Clock sysvar's time and the Cluster account, from the first two accounts of a read. */
function parseHeader(clock: RawAccount, clusterAccount: RawAccount, clusterAddress: Address): { chainTime: number; cluster: Cluster } {
  if (!clock) throw new Error("clock sysvar unreadable");
  if (!clusterAccount) throw new ClusterNotFound(`cluster ${clusterAddress} does not exist on this chain`);
  const b64 = getBase64Encoder();
  const clockBytes = new Uint8Array(b64.encode(clock.data[0]));
  const chainTime = Number(new DataView(clockBytes.buffer, clockBytes.byteOffset).getBigInt64(CLOCK_TIMESTAMP_OFFSET, true));
  return { chainTime, cluster: getClusterDecoder().decode(new Uint8Array(b64.encode(clusterAccount.data[0]))) };
}

function decodeInvoices(addresses: readonly Address[], accounts: readonly RawAccount[], cluster: Address): Keyed<Invoice>[] {
  const invoice = { d: new Uint8Array(getInvoiceDiscriminatorBytes()), decode: (b: Uint8Array) => getInvoiceDecoder().decode(b) };
  const out: Keyed<Invoice>[] = [];
  addresses.forEach((address, i) => {
    const data = decodeOwned(accounts[i], invoice.d, invoice.decode);
    if (data && data.cluster === cluster) out.push({ address, data });
  });
  return out;
}

/** The round and its MemberRounds from raw accounts read at their derived addresses. */
function decodeRoundState(
  round: Address | null,
  roundAccount: RawAccount | undefined,
  mrAddresses: readonly Address[],
  mrAccounts: readonly RawAccount[],
): { round: Keyed<Round> | null; memberRounds: Keyed<MemberRound>[] } {
  if (!round) return { round: null, memberRounds: [] };
  const rd = decodeOwned(roundAccount, new Uint8Array(getRoundDiscriminatorBytes()), (b) => getRoundDecoder().decode(b));
  const mrDisc = new Uint8Array(getMemberRoundDiscriminatorBytes());
  const memberRounds: Keyed<MemberRound>[] = [];
  mrAddresses.forEach((address, i) => {
    const data = decodeOwned(mrAccounts[i], mrDisc, (b) => getMemberRoundDecoder().decode(b));
    if (data && data.round === round) memberRounds.push({ address, data });
  });
  return { round: rd ? { address: round, data: rd } : null, memberRounds };
}

const unique = <T,>(items: readonly T[]): T[] => [...new Set(items)];

export interface ReadOptions {
  /**
   * One getMultipleAccounts call (two when a round has just opened) instead of the program-wide scans. Needs `prev`
   * with its members; it only sees invoices it knows the address of (`known` and those of `prev`).
   */
  light?: boolean;
  /** Invoice addresses known from elsewhere (this browser's notes). They are always read directly, so a lagging scan cannot hide them. */
  known?: readonly Address[];
}

/**
 * One read of the cluster. The full read scans the program (getProgramAccounts for members and invoices, and the
 * round's MemberRounds): it finds accounts nobody knew about, but costs 4-5 calls, is the slow kind on a public node,
 * and an indexing node may return only part of the accounts for a while. The light read asks for every address that is
 * already known in a single getMultipleAccounts. Either way, invoices named in `known` are read directly.
 * `prev` lets us skip re-reading the (rarely changing) member list; pass `refreshMembers` to force it.
 */
export async function readChain(
  rpc: BrowserRpc,
  clusterAddress: Address,
  prev: ChainView | null,
  refreshMembers = false,
  options: ReadOptions = {},
): Promise<ChainView> {
  const known = unique([...(options.known ?? []), ...(prev?.invoices.map((i) => i.address) ?? [])]);
  if (options.light && prev && prev.members.length > 0 && !refreshMembers) return readLight(rpc, clusterAddress, prev, known);
  return readFull(rpc, clusterAddress, prev, refreshMembers, known);
}

async function readLight(rpc: BrowserRpc, clusterAddress: Address, prev: ChainView, known: readonly Address[]): Promise<ChainView> {
  const members = prev.members;
  const prevRound = prev.round?.address ?? null;
  const prevMrs = prevRound ? await memberRoundAddresses(prevRound, members) : [];
  const head: Address[] = [CLOCK_SYSVAR, clusterAddress, ...(prevRound ? [prevRound, ...prevMrs] : [])];
  const accounts = await readAccounts(rpc, [...head, ...known]);
  const { chainTime, cluster } = parseHeader(accounts[0]!, accounts[1]!, clusterAddress);
  const invoices = decodeInvoices(known, accounts.slice(head.length), clusterAddress);

  const roundId = cluster.activeRound !== 0n ? cluster.activeRound : cluster.roundCounter;
  const roundAddress = roundId > 0n ? (await deriveRoundPda(clusterAddress, roundId))[0] : null;
  let state: ReturnType<typeof decodeRoundState>;
  if (roundAddress !== null && roundAddress === prevRound) {
    state = decodeRoundState(roundAddress, accounts[2], prevMrs, accounts.slice(3, 3 + prevMrs.length));
  } else if (roundAddress !== null) {
    // A round opened (or the screen moved on) since the last read: its accounts were not in the call above.
    const mrs = await memberRoundAddresses(roundAddress, members);
    const second = await readAccounts(rpc, [roundAddress, ...mrs]);
    state = decodeRoundState(roundAddress, second[0], mrs, second.slice(1));
  } else {
    state = { round: null, memberRounds: [] };
  }
  return { clusterAddress, chainTime, readAt: performance.now(), cluster: { address: clusterAddress, data: cluster }, members, invoices, ...state };
}

async function readFull(
  rpc: BrowserRpc,
  clusterAddress: Address,
  prev: ChainView | null,
  refreshMembers: boolean,
  known: readonly Address[],
): Promise<ChainView> {
  const { value } = await rpc
    .getMultipleAccounts([CLOCK_SYSVAR, clusterAddress], { encoding: "base64", commitment: "confirmed" })
    .send();
  const { chainTime, cluster } = parseHeader(value[0] as RawAccount, value[1] as RawAccount, clusterAddress);

  const roundId = cluster.activeRound !== 0n ? cluster.activeRound : cluster.roundCounter;
  const roundAddress = roundId > 0n ? (await deriveRoundPda(clusterAddress, roundId))[0] : null;

  const needMembers = refreshMembers || !prev || prev.members.length === 0;
  const [members, scanned, round, memberRounds] = await Promise.all([
    needMembers ? fetchMembers(rpc, clusterAddress) : Promise.resolve(prev.members),
    fetchInvoices(rpc, clusterAddress),
    roundAddress ? fetchMaybeRound(rpc, roundAddress, { commitment: "confirmed" }) : Promise.resolve(null),
    roundAddress ? fetchMemberRounds(rpc, roundAddress) : Promise.resolve([]),
  ]);
  // An indexing node can answer a scan with only some of the accounts: whatever is known is read directly and added.
  const seen = new Set(scanned.map((i) => i.address));
  const missing = known.filter((a) => !seen.has(a));
  const direct = missing.length > 0 ? decodeInvoices(missing, await readAccounts(rpc, missing), clusterAddress) : [];
  return {
    clusterAddress,
    chainTime,
    readAt: performance.now(),
    cluster: { address: clusterAddress, data: cluster },
    members,
    invoices: [...scanned, ...direct],
    round: round && round.exists && roundAddress ? { address: roundAddress, data: round.data } : null,
    memberRounds,
  };
}
