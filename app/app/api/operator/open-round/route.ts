// POST /api/operator/open-round { cluster } → { signature, round, roundId, vault }
// Header x-cluster-token (issued by /api/sandbox/cluster) is required; the reply comes after confirmation.
//
// Server-built template (plan section 6a-7): the operator opens the round and
// fixes the sandbox solver; the relayer pays. Windows follow plan section 6d.

import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { deriveRoundPda, deriveVaultAddress, fetchMaybeCluster, getOpenRoundInstruction } from "@unknot/client";
import { confirmSignature } from "../../_lib/confirm.ts";
import { requireClusterToken } from "../../_lib/cluster-token.ts";
import { addr, BadRequest, errorResponse, json, limited, readJson } from "../../_lib/http.ts";
import { RelayRejection } from "../../_lib/relay-policy.ts";
import { serverRpc, serverSigner } from "../../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Plan section 6d. */
const FUNDING_WINDOW_S = 30n;
const SETTLE_WINDOW_S = 600n;

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "open-round", 6);
  if (blocked) return blocked;
  try {
    const body = await readJson(req);
    const cluster = addr(body, "cluster");
    requireClusterToken(req, cluster);
    const [rpc, operator, solver, relayer] = await Promise.all([
      serverRpc(),
      serverSigner("operator"),
      serverSigner("solver"),
      serverSigner("relayer"),
    ]);
    const account = await fetchMaybeCluster(rpc, cluster);
    if (!account.exists) throw new BadRequest("cluster does not exist");
    const c = account.data;
    if (c.operator !== operator.address) throw new BadRequest("cluster is not run by the sandbox operator");
    if (c.activeRound !== 0n) {
      return json({ error: "RoundAlreadyActive", message: `round ${c.activeRound} is still open` }, 409);
    }

    const roundId = c.roundCounter + 1n;
    const [round] = await deriveRoundPda(cluster, roundId);
    const vault = await deriveVaultAddress(round, c.mint, c.tokenProgram);
    const ix = getOpenRoundInstruction({
      operator,
      payer: relayer,
      cluster,
      round,
      mint: c.mint,
      tokenProgram: c.tokenProgram,
      vault,
      solver: solver.address,
      fundingWindowS: FUNDING_WINDOW_S,
      settleWindowS: SETTLE_WINDOW_S,
    });
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(relayer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions([ix], m),
    );
    const signed = await signTransactionMessageWithSigners(message);
    let signature;
    try {
      signature = await rpc
        .sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: "base64", preflightCommitment: "confirmed" })
        .send();
    } catch (e) {
      throw new RelayRejection("SEND_FAILED", e instanceof Error ? e.message : String(e), 502);
    }
    await confirmSignature(rpc, signature);
    return json({ signature, round, roundId, vault });
  } catch (e) {
    return errorResponse(e);
  }
}
