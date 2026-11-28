// POST /api/solver/settle { round } → { signature, legs, closed, cashUsed, cuLimit }
//
// The server reads the round, its MemberRounds and the cluster's invoices from
// chain, runs @unknot/solver through the same buildSolverInput as the verify page
// (plan section 6c), signs as the round's solver and sends; the relayer pays.
// It first simulates with a generous limit and then sends with measured CU × 1.3
// (plan section 2). A program error is returned by its SPEC name, after confirmation.
// Concurrent requests for one round (a double click) share one transaction.

import { getBase64EncodedWireTransaction, address, type Base64EncodedWireTransaction } from "@solana/kit";
import { fetchRoundSnapshot, planSettlement, RoundState } from "@unknot/client";
import { ProgramRejection, programErrorName, sendAndConfirm } from "../../_lib/confirm.ts";
import { addr, BadRequest, Conflict, errorResponse, json, limited, readJson } from "../../_lib/http.ts";
import { RelayRejection } from "../../_lib/relay-policy.ts";
import { serverRpc, serverSigner } from "../../_lib/server-env.ts";
import { buildSettleTransaction, limitFromMeasurement, SIMULATION_CU_LIMIT } from "../../_lib/settle.ts";
import { singleFlight } from "../../_lib/single-flight.ts";
import { requireRelayerFloor } from "../../_lib/sandbox-limits.ts";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; sends and confirms transactions (fits the Vercel Hobby limit)
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "settle", 6);
  if (blocked) return blocked;
  try {
    const body = await readJson(req);
    const round = addr(body, "round");
    const out = await singleFlight(`settle:${round}`, async () => {
      const [rpc, solver, relayer] = await Promise.all([serverRpc(), serverSigner("solver"), serverSigner("relayer")]);

      let snapshot;
      try {
        snapshot = await fetchRoundSnapshot(rpc, round);
      } catch (e) {
        throw new BadRequest(e instanceof Error ? e.message : String(e));
      }
      const r = snapshot.round.data;
      if (r.solver !== solver.address) throw new BadRequest("round was not opened with the sandbox solver");
      if (r.state !== RoundState.Funding) throw new Conflict("WrongPhase", "round is not in Funding");
      await requireRelayerFloor(async () => (await rpc.getBalance(relayer.address, { commitment: "confirmed" }).send()).value);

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
        const name = programErrorName(sim.err);
        if (name) throw new ProgramRejection(name, `settle_round failed: ${name}`, { logs: sim.logs ?? [] });
        throw new RelayRejection("SIMULATION_FAILED", "settle_round simulation failed", 422, { err: sim.err, logs: sim.logs });
      }

      const cuLimit = limitFromMeasurement(sim.unitsConsumed);
      const wire = getBase64EncodedWireTransaction(await build(cuLimit));
      const signature = await sendAndConfirm(rpc, wire);
      return {
        signature,
        legs: plan.args.invoices.map((invoice, i) => ({ invoice, x: plan.args.legs[i]!.x })),
        closed: plan.result.closed,
        cashUsed: plan.result.cashUsed,
        cuLimit,
      };
    });
    return json(out);
  } catch (e) {
    return errorResponse(e);
  }
}
