// POST /api/rpc: read-only JSON-RPC proxy (see _lib/rpc-proxy.ts).

import { envInt, errorResponse, json, limited } from "../_lib/http.ts";
import { validateRpcRequest } from "../_lib/rpc-proxy.ts";
import { RelayRejection } from "../_lib/relay-policy.ts";
import { ENV } from "../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16_384;
const UPSTREAM_TIMEOUT_MS = 15_000;
/** Per IP per minute. A page polls about 4 reads every 3 s. */
const LIMIT_PER_MINUTE = envInt("UNKNOT_RPC_LIMIT_PER_MINUTE", 600);

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "rpc", LIMIT_PER_MINUTE);
  if (blocked) return blocked;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return json({ error: "BAD_REQUEST", message: "request body too large" }, 400);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return json({ error: "BAD_REQUEST", message: "request body is not JSON" }, 400);
    }
    validateRpcRequest(parsed);
    const url = process.env[ENV.rpcUrl];
    if (!url) throw new RelayRejection("NOT_CONFIGURED", `server is not configured: ${ENV.rpcUrl} is not set`, 503);

    const upstream = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: text,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    }).catch(() => null);
    if (!upstream) return json({ error: "RPC_UNAVAILABLE", message: "The RPC endpoint did not answer." }, 502);
    // Pass the body through untouched: u64 values must not go through JSON.parse here.
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
