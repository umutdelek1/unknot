// Round actions: open (server, operator), deposit_budget for every member (browser, ops keys, 0 included),
// solve in the browser, settle (server, solver), claim (anyone; the relayer is the only signer).

import { getBase64Encoder, type Address, type Signature } from "@solana/kit";
import {
  deriveAta,
  deriveMemberRoundPda,
  deriveVaultAddress,
  fetchRoundSnapshot,
  getAbortRoundInstruction,
  getClaimInstruction,
  getDepositBudgetInstruction,
  parseRoundSettled,
  planSettlement,
  type RoundSnapshot,
  tokenAccountAmount,
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  type Keyed,
  type Member,
  type MemberSigners,
  type Round,
  type RoundSettledEvent,
  type SandboxRole,
  type SettlementPlan,
} from "@unknot/client";
import { ApiError, fundOnServer, openRoundOnServer, settleOnServer } from "./api.ts";
import type { BrowserRpc, ChainView } from "./chain.ts";
import { chainNow, readChain } from "./chain.ts";
import { recordTx } from "./meta.ts";
import { sendRelayed, type TxContext } from "./tx.ts";
import { signersOf } from "./invoices.ts";

export async function openRound(token: string, cluster: Address, chainTime: number | null): Promise<{ roundId: string; round: Address; signature: string }> {
  const r = await openRoundOnServer(token, cluster);
  recordTx(cluster, { kind: "open", ref: r.round, signature: r.signature, time: chainTime });
  return { roundId: r.roundId, round: r.round, signature: r.signature };
}

/** Members that have no MemberRound in this round yet. */
export function membersToFund(view: ChainView): Keyed<Member>[] {
  if (!view.round) return [];
  const funded = new Set(view.memberRounds.map((mr) => mr.data.member));
  return view.members.filter((m) => !funded.has(m.address));
}

/** What each member's ops key holds in the cluster's token (0 when it has no token account yet). Keyed by member address. */
export async function opsBalances(rpc: BrowserRpc, view: ChainView): Promise<Map<Address, bigint>> {
  const { mint, tokenProgram } = view.cluster.data;
  const accounts = await Promise.all(view.members.map(async (m) => (await deriveAta(m.data.opsKey, mint, tokenProgram))[0]));
  if (accounts.length === 0) return new Map();
  const { value } = await rpc.getMultipleAccounts(accounts, { encoding: "base64", commitment: "confirmed" }).send();
  const b64 = getBase64Encoder();
  return new Map(view.members.map((m, i) => [m.address, value[i] ? tokenAccountAmount(new Uint8Array(b64.encode(value[i]!.data[0]))) : 0n]));
}

/**
 * Funds the next round: asks the faucet to mint each member's budget into its ops-key token account (a round-1
 * style all-zero request mints nothing). An earlier request for this round (AlreadyFunded) is not an error: the
 * round then deposits what the accounts already hold.
 */
export async function fundBudgets(token: string, cluster: Address, budgets: ReadonlyMap<Address, bigint>): Promise<void> {
  const wanted = Object.fromEntries([...budgets].filter(([, v]) => v > 0n).map(([k, v]) => [k, v.toString()]));
  if (Object.keys(wanted).length === 0) return;
  try {
    await fundOnServer(token, cluster, wanted);
  } catch (e) {
    if (e instanceof ApiError && e.code === "AlreadyFunded") return;
    throw e;
  }
}

/**
 * deposit_budget for every member that has no MemberRound yet: the whole balance of its ops-key token account
 * (Round 1: nothing, so 0). A member without a budget still gets a MemberRound, otherwise its invoices cannot enter
 * the round; zero needs no token account, so `source` is left out. One relayed transaction per member, in parallel.
 */
export async function depositBudgets(
  ctx: TxContext,
  view: ChainView,
  signers: Record<SandboxRole, MemberSigners>,
): Promise<void> {
  const round = view.round;
  if (!round) throw new Error("no round to fund");
  const { mint, tokenProgram } = view.cluster.data;
  const vault = await deriveVaultAddress(round.address, mint, tokenProgram);
  const balances = await opsBalances(ctx.rpc, view);
  const results = await Promise.allSettled(
    membersToFund(view).map(async (member) => {
      const s = signersOf(member, signers);
      if (!s) throw new Error("This browser does not hold the keys of this cluster.");
      const amount = balances.get(member.address) ?? 0n;
      const [memberRound] = await deriveMemberRoundPda(round.address, member.address);
      const [source] = await deriveAta(member.data.opsKey, mint, tokenProgram);
      const signature = await sendRelayed(ctx, [
        getDepositBudgetInstruction({
          ops: s.ops,
          payer: ctx.relayer,
          round: round.address,
          cluster: view.clusterAddress,
          member: member.address,
          memberRound,
          vault,
          mint,
          tokenProgram,
          source: amount > 0n ? source : undefined,
          amount,
        }),
      ]);
      recordTx(view.clusterAddress, { kind: "deposit", ref: memberRound, signature, time: chainNow(view) });
    }),
  );
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;
}

/** A polled view is reused for the preview while it is younger than this. */
export const VIEW_FRESH_MS = 10_000;

/** The solver's input from what the screen has already read: the round, its cluster, its MemberRounds and the invoices. */
export function snapshotFromView(view: ChainView): RoundSnapshot | null {
  if (!view.round) return null;
  return { round: view.round, cluster: view.cluster, memberRounds: view.memberRounds, invoices: view.invoices };
}

/**
 * A fingerprint of everything the solver's answer depends on: the round and its cutoff, every MemberRound (and its
 * budget), every invoice (outstanding, status, acceptance). When it changes, a preview made earlier is out of date.
 */
export function previewDigest(snapshot: RoundSnapshot): string {
  const mrs = snapshot.memberRounds.map((m) => `${m.address}:${m.data.member}:${m.data.budget}`).sort();
  const invs = snapshot.invoices.map((i) => `${i.address}:${i.data.outstanding}:${i.data.status}:${i.data.acceptedAt}`).sort();
  return [snapshot.round.address, snapshot.round.data.cutoffTs, mrs.join(","), invs.join(",")].join("|");
}

export interface Preview {
  plan: SettlementPlan;
  /** previewDigest of the input the plan was made from. */
  digest: string;
}

/** The plan for a snapshot, with the fingerprint of its input. */
export function previewOf(snapshot: RoundSnapshot): Preview {
  return { plan: planSettlement(snapshot), digest: previewDigest(snapshot) };
}

/**
 * Runs the same solver the server runs, on the same chain state. The round screen has just read all of it (the 3 s
 * poll), so the preview reuses that reading and makes no RPC call at all; a view older than VIEW_FRESH_MS is renewed
 * with one light read first. Without a view, the whole snapshot is read (round, cluster, MemberRounds, invoices).
 */
export async function solvePreview(
  rpc: BrowserRpc,
  round: Address,
  view: ChainView | null = null,
  known: readonly Address[] = [],
  perfNow: number = performance.now(),
): Promise<Preview> {
  if (view && view.round?.address === round) {
    const current = perfNow - view.readAt < VIEW_FRESH_MS ? view : await readChain(rpc, view.clusterAddress, view, false, { light: true, known });
    const snapshot = snapshotFromView(current);
    if (snapshot && snapshot.round.address === round) return previewOf(snapshot);
  }
  return previewOf(await fetchRoundSnapshot(rpc, round));
}

export async function settle(cluster: Address, round: Address, chainTime: number | null): Promise<{ signature: string }> {
  const r = await settleOnServer(round);
  recordTx(cluster, { kind: "settle", ref: round, signature: r.signature, time: chainTime });
  return { signature: r.signature };
}

/**
 * claim: the destination is ATA(payout_owner, mint, token program), checked first by the program. Anyone may send it;
 * the relayer is the only signer. Amount 0 moves nothing and opens no token account.
 */
export async function claimFor(ctx: TxContext, view: ChainView, member: Keyed<Member>): Promise<string> {
  const round = view.round;
  if (!round) throw new Error("no round to claim from");
  const { mint, tokenProgram } = view.cluster.data;
  const [destination] = await deriveAta(member.data.payoutOwner, mint, tokenProgram);
  const [memberRound] = await deriveMemberRoundPda(round.address, member.address);
  const vault = await deriveVaultAddress(round.address, mint, tokenProgram);
  const signature = await sendRelayed(ctx, [
    getClaimInstruction({
      destination,
      member: member.address,
      payoutOwner: member.data.payoutOwner,
      cluster: view.clusterAddress,
      round: round.address,
      memberRound,
      vault,
      mint,
      tokenProgram,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
      payer: ctx.relayer,
    }),
  ]);
  recordTx(view.clusterAddress, { kind: "claim", ref: memberRound, signature, time: chainNow(view) });
  return signature;
}

/** Anyone may abort a round once settle_deadline has passed. Any member's ops key serves as the signer. */
export async function abortExpiredRound(
  ctx: TxContext,
  view: ChainView,
  round: Keyed<Round>,
  signers: Record<SandboxRole, MemberSigners>,
): Promise<string> {
  const caller = Object.values(signers)[0]?.ops;
  if (!caller) throw new Error("This browser does not hold the keys of this cluster.");
  const signature = await sendRelayed(ctx, [
    getAbortRoundInstruction({ caller, cluster: view.clusterAddress, round: round.address }),
  ]);
  recordTx(view.clusterAddress, { kind: "abort", ref: round.address, signature, time: chainNow(view) });
  return signature;
}

/** The settlement of a round as chain recorded it: the RoundSettled event, the transaction that carried it, its chain time. */
export interface Settlement {
  event: RoundSettledEvent;
  signature: string;
  /** Unix seconds; null when the node reports no block time. */
  blockTime: number | null;
}

/**
 * The RoundSettled event of a round, from the settle transaction's logs. With the signature (this browser sent it)
 * one transaction is read; otherwise the round's recent signatures are scanned, newest first (claims come after
 * the settlement). Null when it cannot be found.
 */
export async function fetchSettlement(rpc: BrowserRpc, round: Address, signature: string | null): Promise<Settlement | null> {
  const read = async (sig: string, tries: number): Promise<Settlement | null> => {
    for (let i = 0; i < tries; i++) {
      const tx = await rpc.getTransaction(sig as Signature, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }).send();
      if (tx) {
        const event = parseRoundSettled(tx.meta?.logMessages);
        return event && event.round === round ? { event, signature: sig, blockTime: tx.blockTime === null ? null : Number(tx.blockTime) } : null;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    return null;
  };
  if (signature) {
    const found = await read(signature, 6);
    if (found) return found;
  }
  const recent = await rpc.getSignaturesForAddress(round, { limit: 25, commitment: "confirmed" }).send();
  for (const s of recent) {
    if (s.err || s.signature === signature) continue;
    const found = await read(s.signature, 1);
    if (found) return found;
  }
  return null;
}
