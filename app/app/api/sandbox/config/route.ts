// GET /api/sandbox/config → { program, relayer, mint, network, relayerLamports, relayerLow }
// What the browser needs to build relayed transactions: the fee payer's address (the
// relayer signs last on the server), the cluster's mint and the network label. Also how much SOL the relayer
// has left (read from chain; null when the read fails) and whether that is below the floor under which /api/relay
// refuses to send (RELAYER_MIN_BALANCE), so the screens can say so before a click fails.

import { UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { errorResponse, json } from "../../_lib/http.ts";
import { RELAYER_MIN_BALANCE } from "../../_lib/relay.ts";
import { isLocalRpc, serverRpc, serverSigner, teurcMint } from "../../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const rpc = await serverRpc();
    const relayer = await serverSigner("relayer");
    // A failed balance read must not take the config down: the screens then simply do not know ("—").
    const lamports = await rpc
      .getBalance(relayer.address, { commitment: "confirmed" })
      .send()
      .then((r) => r.value)
      .catch(() => null);
    return json({
      program: UNKNOT_PROGRAM_ADDRESS,
      relayer: relayer.address,
      mint: teurcMint(),
      network: isLocalRpc() ? "localnet" : "devnet",
      relayerLamports: lamports,
      relayerLow: lamports !== null && lamports < RELAYER_MIN_BALANCE,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
