// POST /api/solver/settle { round } → { signature, legs, closed, cashUsed, cuLimit }
//
// The server reads the round, its MemberRounds and the cluster's invoices from
// chain, runs @unknot/solver through the same buildSolverInput as the verify page
// (plan section 6c), signs as the round's solver and sends; the relayer pays.
// It first simulates with a generous limit and then sends with measured CU × 1.3
// (plan section 2). A program error is returned by its SPEC name.

import { getBase64EncodedWireTransaction, address, type Base64EncodedWireTransaction } from "@solana/kit";
import { customErrorCode, fetchRoundSnapshot, planSettlement, RoundState, unknotErrorName } from "@unknot/client";
import { confirmSignature } from "../../_lib/confirm.ts";
import { addr, BadRequest, errorResponse, json, limited, readJson } from "../../_lib/http.ts";
import { RelayRejection } from "../../_lib/relay-policy.ts";
import { serverRpc, serverSigner } from "../../_lib/server-env.ts";
import { buildSettleTransaction, limitFromMeasurement, SIMULATION_CU_LIMIT } from "../../_lib/settle.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "settle", 6);
  if (blocked) return blocked;
  try {
    const body = await readJson(req);
    const round = addr(body, "round");
    const [rpc, solver, relayer] = await Promise.all([serverRpc(), serverSigner("solver"), serverSigner("relayer")]);

    let snapshot;
    try {
      snapshot = await fetchRoundSnapshot(rpc, round);
    } catch (e) {
      throw new BadRequest(e instanceof Error ? e.message : String(e));
    }
    const r = snapshot.round.data;
    if (r.solver !== solver.address) throw new BadRequest("round was not opened with the sandbox solver");
    if (r.state !== RoundState.Funding) return json({ error: "WrongPhase", message: "round is not in Funding" }, 409);

    const plan = planSettlement(snapshot);
    const cluster = address(snapshot.cluster.address);
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const build = (cuLimit: number) =>
      buildSettleTransaction({ plan, solver, relayer, cluster, round, blockhash, cuLimit });

    const probe = getBase64EncodedWireTransaction(await build(SIMULATION_CU_LIMIT));
    const { value: sim } = await rpc
      .simulateTransaction(probe as Base64EncodedWireTransaction, {
        encoding: "base64",
        commitment: "confirmed",
        sigVerify: true,
        replaceRecentBlockhash: false,
      })
      .send();
    if (sim.err) {
      const code = customErrorCode(sim.err);
      const name = code === null ? null : unknotErrorName(code);
      return json(
        { error: name ?? "SIMULATION_FAILED", message: name ? `settle_round failed: ${name}` : "settle_round simulation failed", logs: sim.logs },
        422,
      );
    }

    const cuLimit = limitFromMeasurement(sim.unitsConsumed);
    const wire = getBase64EncodedWireTransaction(await build(cuLimit));
    let signature;
    try {
      signature = await rpc
        .sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed" })
        .send();
    } catch (e) {
      throw new RelayRejection("SEND_FAILED", e instanceof Error ? e.message : String(e), 502);
    }
    await confirmSignature(rpc, signature);
    return json({
      signature,
      legs: plan.args.invoices.map((invoice, i) => ({ invoice, x: plan.args.legs[i]!.x })),
      closed: plan.result.closed,
      cashUsed: plan.result.cashUsed,
      cuLimit,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
