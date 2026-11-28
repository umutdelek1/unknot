// POST /api/sandbox/fund { cluster, budgets? } → { round, total, minted: [{ member, opsKey, account, amount, signature }] }
//
// The tEURC faucet for the budgeted round (plan section 6b, "Tur 2 bütçesi"). Before open_round the browser asks for
// the budgets of the next round; the server mints them into the members' ops-key token accounts (the relayer opens
// the accounts and pays), and the browser then deposits them with deposit_budget.
//
//   - needs the cluster token (x-cluster-token) issued by /api/sandbox/cluster;
//   - sandbox clusters only: the cluster's operator is the sandbox operator and its mint is tEURC, whose mint
//     authority (UNKNOT_FAUCET_KEYPAIR) lives on the server and signs nothing else;
//   - once per round: only while no round is active, not again while an ops account of the cluster still holds
//     tokens from an earlier request for this round, and never again for an ops account that was closed (the
//     relayer would pay its rent each time: security review 2, H-1); at most five members;
//   - stops at the relayer floor, like /api/relay;
//   - capped per member: min(100,000 tEURC, the member's remaining debt on chain), whole cents;
//   - `budgets` maps member address → base units (decimal string); omitted, every member gets
//     DEFAULT_BUDGET_PERCENT of its remaining debt, computed here from chain with the same function as the UI.
//
// Server-built templates are outside the relayer policy (plan section 6a-7): nothing from the browser is signed.

import { getCreateAssociatedTokenIdempotentInstructionAsync, getMintToInstruction } from "@solana-program/token";
import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64Encoder,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
} from "@solana/kit";
import {
  defaultBudgets,
  deriveAta,
  fetchInvoices,
  fetchMaybeCluster,
  fetchMembers,
  memberDebts,
  MemberStatus,
  TOKEN_PROGRAM_ADDRESS,
  tokenAccountAmount,
} from "@unknot/client";
import { requireClusterToken } from "../../_lib/cluster-token.ts";
import { sendAndConfirm } from "../../_lib/confirm.ts";
import { checkOnceThisRound, resolveBudgets, type FundMember, type OpsAccount } from "../../_lib/fund.ts";
import { addr, BadRequest, Conflict, errorResponse, json, limited, readJson } from "../../_lib/http.ts";
import { requireRelayerFloor } from "../../_lib/sandbox-limits.ts";
import { serverRpc, serverSigner, teurcMint } from "../../_lib/server-env.ts";
import { singleFlight } from "../../_lib/single-flight.ts";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; sends and confirms transactions (fits the Vercel Hobby limit)
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "sandbox-fund", 6);
  if (blocked) return blocked;
  try {
    const body = await readJson(req);
    const cluster = addr(body, "cluster");
    requireClusterToken(req, cluster);
    const out = await singleFlight(`fund:${cluster}`, async () => {
      const [rpc, operator, faucet, relayer] = await Promise.all([
        serverRpc(),
        serverSigner("operator"),
        serverSigner("faucet"),
        serverSigner("relayer"),
      ]);
      const mint = teurcMint();
      const account = await fetchMaybeCluster(rpc, cluster, { commitment: "confirmed" });
      if (!account.exists) throw new BadRequest("cluster does not exist");
      const c = account.data;
      if (c.operator !== operator.address) throw new BadRequest("cluster is not run by the sandbox operator");
      if (c.mint !== mint || c.tokenProgram !== TOKEN_PROGRAM_ADDRESS) throw new BadRequest("cluster does not use the sandbox token");
      if (c.activeRound !== 0n) throw new Conflict("RoundAlreadyActive", `round ${c.activeRound} is already open; budgets are funded before a round opens`);

      const [members, invoices] = await Promise.all([fetchMembers(rpc, cluster), fetchInvoices(rpc, cluster)]);
      const debts = memberDebts(invoices);
      const active: FundMember[] = members
        .filter((m) => m.data.status === MemberStatus.Active)
        .map((m) => ({ member: m.address, opsKey: m.data.opsKey, debt: debts.get(m.address) ?? 0n }));
      const chosen = resolveBudgets(
        active,
        body.budgets,
        defaultBudgets(active.map((m) => m.member), invoices),
      );
      const round = c.roundCounter + 1n;
      if (chosen.length === 0) return { round, total: 0n, minted: [] };

      // Once per round, on chain state the visitor cannot undo (security review 2, H-1): see checkOnceThisRound.
      const accounts = await Promise.all(active.map(async (m) => ({ m, ata: (await deriveAta(m.opsKey as Address, mint, c.tokenProgram))[0] })));
      const { value } = await rpc
        .getMultipleAccounts(accounts.map((a) => a.ata), { encoding: "base64", commitment: "confirmed" })
        .send();
      const b64 = getBase64Encoder();
      const states: OpsAccount[] = await Promise.all(
        accounts.map(async ({ m, ata }, i) => {
          const info = value[i];
          if (info) return { member: m.member, exists: true, amount: tokenAccountAmount(new Uint8Array(b64.encode(info.data[0]))), closedBefore: false };
          // A missing account with a history was closed: the faucet does not pay its rent again.
          const history = await rpc.getSignaturesForAddress(ata, { limit: 1, commitment: "confirmed" }).send();
          return { member: m.member, exists: false, amount: 0n, closedBefore: history.length > 0 };
        }),
      );
      checkOnceThisRound(states, round);
      await requireRelayerFloor(async () => (await rpc.getBalance(relayer.address, { commitment: "confirmed" }).send()).value);

      const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
      const minted = await Promise.all(
        chosen.map(async ({ member, amount }) => {
          const owner = member.opsKey as Address;
          const [token] = await deriveAta(owner, mint, c.tokenProgram);
          const message = pipe(
            createTransactionMessage({ version: 0 }),
            (m) => setTransactionMessageFeePayerSigner(relayer, m),
            (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
            async (m) =>
              appendTransactionMessageInstructions(
                [
                  await getCreateAssociatedTokenIdempotentInstructionAsync({ payer: relayer, owner, mint }),
                  getMintToInstruction({ mint, token, mintAuthority: faucet, amount }),
                ],
                m,
              ),
          );
          const signed = await signTransactionMessageWithSigners(await message);
          const signature = await sendAndConfirm(rpc, getBase64EncodedWireTransaction(signed));
          return { member: member.member, opsKey: member.opsKey, account: token, amount, signature };
        }),
      );
      return { round, total: minted.reduce((s, m) => s + m.amount, 0n), minted };
    });
    return json(out);
  } catch (e) {
    return errorResponse(e);
  }
}
