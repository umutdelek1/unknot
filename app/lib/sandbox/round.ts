// Round actions: open (server, operator), deposit_budget for every member (browser, ops keys, 0 included),
// solve in the browser, settle (server, solver), claim (anyone; the relayer is the only signer).

import type { Address } from "@solana/kit";
import {
  deriveAta,
  deriveMemberRoundPda,
  deriveVaultAddress,
  fetchRoundSnapshot,
  getAbortRoundInstruction,
  getClaimInstruction,
  getDepositBudgetInstruction,
  planSettlement,
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  type Keyed,
  type Member,
  type MemberSigners,
  type Round,
  type SandboxRole,
  type SettlementPlan,
} from "@unknot/client";
import { openRoundOnServer, settleOnServer } from "./api.ts";
import type { BrowserRpc, ChainView } from "./chain.ts";
import { chainNow } from "./chain.ts";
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

/**
 * deposit_budget with amount 0 for every member that has none yet (a member without a budget still gets a
 * MemberRound, otherwise its invoices cannot enter the round). One relayed transaction per member, in parallel.
 * Zero needs no token account: `source` is left out.
 */
export async function depositZeroBudgets(
  ctx: TxContext,
  view: ChainView,
  signers: Record<SandboxRole, MemberSigners>,
): Promise<void> {
  const round = view.round;
  if (!round) throw new Error("no round to fund");
  const { mint, tokenProgram } = view.cluster.data;
  const vault = await deriveVaultAddress(round.address, mint, tokenProgram);
  const results = await Promise.allSettled(
    membersToFund(view).map(async (member) => {
      const s = signersOf(member, signers);
      if (!s) throw new Error("This browser does not hold the keys of this cluster.");
      const [memberRound] = await deriveMemberRoundPda(round.address, member.address);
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
          amount: 0n,
        }),
      ]);
      recordTx(view.clusterAddress, { kind: "deposit", ref: memberRound, signature, time: chainNow(view) });
    }),
  );
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;
}

/** Runs the same solver the server runs, on the same chain state (fetchRoundSnapshot → planSettlement). */
export async function solvePreview(rpc: BrowserRpc, round: Address): Promise<SettlementPlan> {
  return planSettlement(await fetchRoundSnapshot(rpc, round));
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
