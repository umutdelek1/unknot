// POST /api/relay: checks a member-signed transaction against the relayer
// policy (plan 6a), signs it last as fee payer and sends it.
// GET /api/relay: what the browser needs to build one (relayer address,
// program id, a recent blockhash).

import { UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { ApiError, errorResponse, json, readJson } from "../_lib/http.ts";
import { clientRelayPolicy, clusterOfTransaction } from "../_lib/relay-config.ts";
import { decodeTransaction } from "../_lib/relay-policy.ts";
import { kitRelayRpc, relayTransaction } from "../_lib/relay.ts";
import { clientIp, rateLimit } from "../_lib/rate-limit.ts";
import { serverRpc, serverSigner } from "../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PER_IP_PER_MINUTE = 60;
const PER_CLUSTER_PER_MINUTE = 120;

export async function GET(): Promise<Response> {
  try {
    const [relayer, rpc] = await Promise.all([serverSigner("relayer"), serverRpc()]);
    const { value } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    return json({ relayer: relayer.address, programId: UNKNOT_PROGRAM_ADDRESS, blockhash: value });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const ip = rateLimit(`relay:ip:${clientIp(request.headers)}`, PER_IP_PER_MINUTE, 60_000);
    if (!ip.ok) {
      return json({ error: "RATE_LIMITED", message: "too many requests" }, 429, { "retry-after": String(ip.retryAfterS) });
    }
    const body = await readJson(request);
    if (typeof body.transaction !== "string") throw new ApiError("BAD_REQUEST", "transaction (base64) is required", 400);
    if (body.attack !== undefined && typeof body.attack !== "boolean") {
      throw new ApiError("BAD_REQUEST", "attack must be a boolean", 400);
    }
    const policy = clientRelayPolicy();
    const cluster = clusterOfTransaction(decodeTransaction(body.transaction), policy);
    if (cluster) {
      const c = rateLimit(`relay:cluster:${cluster}`, PER_CLUSTER_PER_MINUTE, 60_000);
      if (!c.ok) {
        return json({ error: "RATE_LIMITED", message: "too many requests for this cluster" }, 429, {
          "retry-after": String(c.retryAfterS),
        });
      }
    }
    const [relayer, rpc] = await Promise.all([serverSigner("relayer"), serverRpc()]);
    const result = await relayTransaction(
      { transaction: body.transaction, attack: body.attack === true },
      { rpc: kitRelayRpc(rpc), relayer, policy },
    );
    return json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
