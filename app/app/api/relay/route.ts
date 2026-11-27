// POST /api/relay { transaction: base64 } → { signature }
// The browser's partially signed transaction is checked against the relayer
// policy (plan section 6a), simulated, then signed last by the relayer and sent.

import { unknotInstructionAccountNames, UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { envInt, errorResponse, json, limited, readJson, str } from "../_lib/http.ts";
import { kitRelayRpc } from "../_lib/kit-rpc.ts";
import { relayTransaction } from "../_lib/relay.ts";
import { serverRpc, serverSigner } from "../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Per IP per minute. A full sandbox setup is about 15 relayed transactions. */
const RELAY_LIMIT_PER_MINUTE = envInt("UNKNOT_RELAY_LIMIT_PER_MINUTE", 40);

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "relay", RELAY_LIMIT_PER_MINUTE);
  if (blocked) return blocked;
  try {
    const body = await readJson(req, 4_096);
    const transaction = str(body, "transaction", 2_048);
    const [rpc, relayer] = await Promise.all([serverRpc(), serverSigner("relayer")]);
    const { signature } = await relayTransaction(transaction, {
      rpc: kitRelayRpc(rpc),
      relayer,
      policy: { unknotProgram: UNKNOT_PROGRAM_ADDRESS, unknotAccountNames: unknotInstructionAccountNames },
    });
    return json({ signature });
  } catch (e) {
    return errorResponse(e);
  }
}
