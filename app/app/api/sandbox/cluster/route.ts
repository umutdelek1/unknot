// POST /api/sandbox/cluster: creates a sandbox cluster (operator = server key,
// mint = tEURC) and returns the five add_member transactions, signed by the
// operator, for the browser to co-sign with each admin key and send through
// /api/relay (plan 6b, steps 1-3).

import { errorResponse, json, readJson } from "../../_lib/http.ts";
import { clientIp, rateLimit } from "../../_lib/rate-limit.ts";
import { createSandboxCluster, parseSandboxClusterRequest } from "../../_lib/sandbox-cluster.ts";
import { serverRpc, serverSigner, teurcMint } from "../../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PER_IP_PER_10_MINUTES = 5;

export async function POST(request: Request): Promise<Response> {
  try {
    const limit = rateLimit(`sandbox-cluster:${clientIp(request.headers)}`, PER_IP_PER_10_MINUTES, 600_000);
    if (!limit.ok) {
      return json({ error: "RATE_LIMITED", message: "too many new clusters" }, 429, {
        "retry-after": String(limit.retryAfterS),
      });
    }
    const body = await readJson(request);
    const [operator, relayer, solver, faucet, rpc] = await Promise.all([
      serverSigner("operator"),
      serverSigner("relayer"),
      serverSigner("solver"),
      serverSigner("faucet"),
      serverRpc(),
    ]);
    const members = parseSandboxClusterRequest(body, [operator, relayer, solver, faucet].map((s) => s.address));
    const result = await createSandboxCluster(members, { rpc, operator, relayer, mint: teurcMint() });
    return json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
