// POST /api/solver/settle { cluster, round }: the server builds the round's
// input from chain accounts, solves it with packages/solver, lays out
// settle_round with toSettleArgs and sends it signed by the round's solver
// (plan 6b "Tur" 3). The browser supplies no x values.

import { errorResponse, json, readJson } from "../../_lib/http.ts";
import { rateLimit } from "../../_lib/rate-limit.ts";
import { parseClusterAddress, parseRoundId, settleSandboxRound } from "../../_lib/rounds.ts";
import { serverRpc, serverSigner } from "../../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PER_CLUSTER_PER_MINUTE = 6;

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await readJson(request);
    const cluster = parseClusterAddress(body);
    const roundId = parseRoundId(body);
    const limit = rateLimit(`settle:${cluster}`, PER_CLUSTER_PER_MINUTE, 60_000);
    if (!limit.ok) {
      return json({ error: "RATE_LIMITED", message: "too many requests" }, 429, { "retry-after": String(limit.retryAfterS) });
    }
    const [operator, relayer, solver, rpc] = await Promise.all([
      serverSigner("operator"),
      serverSigner("relayer"),
      serverSigner("solver"),
      serverRpc(),
    ]);
    return json(await settleSandboxRound(cluster, roundId, { rpc, operator: operator.address, solver, relayer }));
  } catch (e) {
    return errorResponse(e);
  }
}
