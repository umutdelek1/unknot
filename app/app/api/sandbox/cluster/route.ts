// POST /api/sandbox/cluster → { cluster, clusterId, signature, token, ... }
//
// Creates a sandbox cluster: init_cluster with the plan section 6d windows
// (eligibility delay 15 s, min window 15 s; open_round later uses 30 s funding and
// 600 s settle). The operator signs, the relayer pays. The reply carries the cluster
// token (HMAC bound to this cluster address) that /api/operator/add-member and
// /api/operator/open-round demand from now on.

import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from "@solana/kit";
import { deriveClusterPda, getInitClusterInstruction } from "@unknot/client";
import { sendAndConfirm } from "../../_lib/confirm.ts";
import { errorResponse, json, limited } from "../../_lib/http.ts";
import { serverRpc, serverSigner, teurcMint } from "../../_lib/server-env.ts";
import { signClusterToken } from "../../_lib/cluster-token.ts";
import { CLUSTERS_PER_IP_PER_HOUR, requireRelayerFloor } from "../../_lib/sandbox-limits.ts";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; sends and confirms transactions (fits the Vercel Hobby limit)
export const dynamic = "force-dynamic";

/** Plan section 6d. */
const SANDBOX_ELIGIBILITY_DELAY_S = 15n;
const SANDBOX_MIN_WINDOW_S = 15n;

/** Random u64 id; the PDA is ["cluster", operator, id]. */
function randomClusterId(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return new DataView(bytes.buffer).getBigUint64(0, true);
}

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "sandbox-cluster", 6) ?? limited(req, "sandbox-cluster-hour", CLUSTERS_PER_IP_PER_HOUR, 3_600_000);
  if (blocked) return blocked;
  try {
    const [rpc, operator, relayer] = await Promise.all([serverRpc(), serverSigner("operator"), serverSigner("relayer")]);
    await requireRelayerFloor(async () => (await rpc.getBalance(relayer.address, { commitment: "confirmed" }).send()).value);
    const mint = teurcMint();
    const clusterId = randomClusterId();
    const [clusterAddress] = await deriveClusterPda(operator.address, clusterId);
    const ix = getInitClusterInstruction({
      operator,
      payer: relayer,
      cluster: clusterAddress,
      mint,
      clusterId,
      eligibilityDelayS: SANDBOX_ELIGIBILITY_DELAY_S,
      minWindowS: SANDBOX_MIN_WINDOW_S,
    });

    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayerSigner(relayer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions([ix], m),
    );
    const signed = await signTransactionMessageWithSigners(message);
    const signature = await sendAndConfirm(rpc, getBase64EncodedWireTransaction(signed));
    return json({
      cluster: clusterAddress,
      clusterId,
      signature,
      token: signClusterToken(clusterAddress),
      eligibilityDelayS: SANDBOX_ELIGIBILITY_DELAY_S,
      minWindowS: SANDBOX_MIN_WINDOW_S,
      mint,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
