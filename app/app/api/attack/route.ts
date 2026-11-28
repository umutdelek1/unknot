// POST /api/attack { cluster, round, scenario: "overbudget" | "ineligible", record?: boolean }
//   → { scenario, error, logs, signature }
//
// Fraud desk (docs/DESIGN.md §7.10): the two "solver key stolen" attacks. Needs the cluster token, runs only
// against devnet or a local validator (serverRpc refuses anything else), builds exactly two fixed settle_round
// transactions and signs no other. Each is simulated first; a rejected simulation answers 200 with the program's
// SPEC error name (that is the expected result), and with record: true the rejected transaction is also sent
// with skipPreflight so it shows up in Explorer. See _lib/attack.ts for the safeguards.

import { getBase64Encoder, type Address, type Base64EncodedWireTransaction, type Signature } from "@solana/kit";
import { fetchRoundSnapshot } from "@unknot/client";
import { ATTACK_SCENARIOS, stageAttack, type AttackRpc, type AttackScenario } from "../_lib/attack.ts";
import { requireClusterToken } from "../_lib/cluster-token.ts";
import { addr, BadRequest, errorResponse, json, limited, readJson, str } from "../_lib/http.ts";
import { serverRpc, serverSigner } from "../_lib/server-env.ts";
import { requireRelayerFloor } from "../_lib/sandbox-limits.ts";
import { singleFlight } from "../_lib/single-flight.ts";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; a recorded attempt waits up to 30 s for confirmation
export const dynamic = "force-dynamic";

const CLOCK_SYSVAR = "SysvarC1ock11111111111111111111111111111111" as Address;
/** unix_timestamp (i64) inside the serialized Clock sysvar. */
const CLOCK_TIMESTAMP_OFFSET = 32;

type Rpc = Awaited<ReturnType<typeof serverRpc>>;

function kitAttackRpc(rpc: Rpc): AttackRpc {
  return {
    snapshot: (round) => fetchRoundSnapshot(rpc, round),
    async chainTime() {
      const { value } = await rpc.getAccountInfo(CLOCK_SYSVAR, { encoding: "base64", commitment: "confirmed" }).send();
      if (!value) throw new Error("clock sysvar unreadable");
      const bytes = new Uint8Array(getBase64Encoder().encode(value.data[0]));
      return new DataView(bytes.buffer, bytes.byteOffset).getBigInt64(CLOCK_TIMESTAMP_OFFSET, true);
    },
    async blockhash() {
      return (await rpc.getLatestBlockhash({ commitment: "confirmed" }).send()).value;
    },
    async simulate(wire) {
      const { value } = await rpc
        .simulateTransaction(wire, { encoding: "base64", commitment: "confirmed", sigVerify: true, replaceRecentBlockhash: false })
        .send();
      return { err: value.err, logs: value.logs ?? [] };
    },
    async sendRecorded(wire: Base64EncodedWireTransaction) {
      const signature: Signature = await rpc
        .sendTransaction(wire, { encoding: "base64", skipPreflight: true, preflightCommitment: "confirmed" })
        .send();
      const end = Date.now() + 30_000;
      while (Date.now() < end) {
        const { value } = await rpc.getSignatureStatuses([signature]).send();
        const status = value[0];
        if (status && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
          return { signature, err: status.err };
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      throw new Error("the recorded transaction was not confirmed in time");
    },
  };
}

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "attack", 20);
  if (blocked) return blocked;
  try {
    const body = await readJson(req, 1_024);
    const cluster = addr(body, "cluster");
    const round = addr(body, "round");
    const scenario = str(body, "scenario", 32);
    if (!(ATTACK_SCENARIOS as readonly string[]).includes(scenario)) {
      throw new BadRequest(`"scenario" must be one of ${ATTACK_SCENARIOS.join(", ")}`);
    }
    if (body.record !== undefined && typeof body.record !== "boolean") throw new BadRequest('"record" must be a boolean');
    requireClusterToken(req, cluster);
    const out = await singleFlight(`attack:${round}:${scenario}`, async () => {
      // serverRpc refuses every cluster but devnet (and a local validator).
      const [rpc, solver, relayer, operator] = await Promise.all([
        serverRpc(),
        serverSigner("solver"),
        serverSigner("relayer"),
        serverSigner("operator"),
      ]);
      await requireRelayerFloor(async () => (await rpc.getBalance(relayer.address, { commitment: "confirmed" }).send()).value);
      return stageAttack(
        { rpc: kitAttackRpc(rpc), solver, relayer, operator: operator.address },
        { cluster, round, scenario: scenario as AttackScenario, record: body.record === true },
      );
    });
    return json(out);
  } catch (e) {
    return errorResponse(e);
  }
}
