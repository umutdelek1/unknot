// POST /api/operator/open-round { cluster }: the sandbox operator opens the
// cluster's next round; its solver is the server's SOLVER key (plan 6b "Tur" 1).

import { errorResponse, json, readJson } from "../../_lib/http.ts";
import { rateLimit } from "../../_lib/rate-limit.ts";
import { openSandboxRound, parseClusterAddress } from "../../_lib/rounds.ts";
import { serverRpc, serverSigner } from "../../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PER_CLUSTER_PER_MINUTE = 6;

export async function POST(request: Request): Promise<Response> {
  try {
    const cluster = parseClusterAddress(await readJson(request));
    const limit = rateLimit(`open-round:${cluster}`, PER_CLUSTER_PER_MINUTE, 60_000);
    if (!limit.ok) {
      return json({ error: "RATE_LIMITED", message: "too many requests" }, 429, { "retry-after": String(limit.retryAfterS) });
    }
    const [operator, relayer, solver, rpc] = await Promise.all([
      serverSigner("operator"),
      serverSigner("relayer"),
      serverSigner("solver"),
      serverRpc(),
    ]);
    return json(await openSandboxRound(cluster, { rpc, operator, relayer, solver: solver.address }));
  } catch (e) {
    return errorResponse(e);
  }
}
