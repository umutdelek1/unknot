// GET /api/sandbox/config → { program, relayer, mint, network }
// What the browser needs to build relayed transactions: the fee payer's address (the
// relayer signs last on the server), the cluster's mint and the network label.

import { UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { errorResponse, json } from "../../_lib/http.ts";
import { isLocalRpc, serverRpc, serverSigner, teurcMint } from "../../_lib/server-env.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    await serverRpc();
    const relayer = await serverSigner("relayer");
    return json({
      program: UNKNOT_PROGRAM_ADDRESS,
      relayer: relayer.address,
      mint: teurcMint(),
      network: isLocalRpc() ? "localnet" : "devnet",
    });
  } catch (e) {
    return errorResponse(e);
  }
}
