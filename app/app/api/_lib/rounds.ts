// Round actions the server signs itself (plan 6b "Tur"). Server only.
//
// openSandboxRound: the operator opens round round_counter + 1 with the
//   server's SOLVER key as the round's solver.
// settleSandboxRound: the solver reads the round from chain, solves it with
//   packages/solver, builds settle_round with toSettleArgs and sends it. No
//   x value comes from the browser.
//
// Both act only on clusters whose operator is the sandbox operator.

import { isAddress, type Address, type KeyPairSigner, type Signature } from "@solana/kit";
import {
  deriveRoundPda,
  deriveVaultAddress,
  fetchCluster,
  fetchRound,
  fetchRoundSnapshot,
  buildSolverInput,
  getOpenRoundInstruction,
  getSettleRoundInstructionFromArgs,
  RoundState,
  type Cluster,
} from "@unknot/client";
import { solve, toSettleArgs, type Fill } from "@unknot/solver";
import { ApiError } from "./http.ts";
import { FUNDING_WINDOW_S, SERVER_CU_PRICE, SETTLE_WINDOW_S } from "./sandbox-config.ts";
import {
  computeBudgetInstructions,
  measureComputeUnitLimit,
  sendServerTransaction,
  type ServerRpc,
} from "./server-tx.ts";

const SYSTEM_PROGRAM = "11111111111111111111111111111111" as Address;
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" as Address;

export function parseClusterAddress(body: Record<string, unknown>): Address {
  const cluster = body.cluster;
  if (typeof cluster !== "string" || !isAddress(cluster)) {
    throw new ApiError("BAD_REQUEST", "cluster must be an address", 400);
  }
  return cluster;
}

/** `round` as a positive integer id (number or decimal string). */
export function parseRoundId(body: Record<string, unknown>): bigint {
  const raw = body.round;
  const ok =
    (typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0) ||
    (typeof raw === "string" && /^[1-9][0-9]{0,19}$/.test(raw));
  if (!ok) throw new ApiError("BAD_REQUEST", "round must be a positive integer id", 400);
  const id = BigInt(raw as number | string);
  if (id > 2n ** 64n - 1n) throw new ApiError("BAD_REQUEST", "round id out of range", 400);
  return id;
}

async function sandboxCluster(rpc: ServerRpc, cluster: Address, operator: Address): Promise<Cluster> {
  let account;
  try {
    account = await fetchCluster(rpc, cluster);
  } catch {
    throw new ApiError("NOT_FOUND", "cluster not found", 404);
  }
  if (account.data.operator !== operator) {
    throw new ApiError("FORBIDDEN", "not a sandbox cluster (its operator is not the sandbox operator)", 403);
  }
  return account.data;
}

export interface OpenRoundDeps {
  rpc: ServerRpc;
  operator: KeyPairSigner;
  relayer: KeyPairSigner;
  solver: Address;
}

export interface OpenRoundResult {
  round: Address;
  roundId: bigint;
  signature: Signature;
  cutoffTs: bigint;
  fundingDeadline: bigint;
  settleDeadline: bigint;
}

export async function openSandboxRound(cluster: Address, deps: OpenRoundDeps): Promise<OpenRoundResult> {
  const { rpc, operator, relayer, solver } = deps;
  const c = await sandboxCluster(rpc, cluster, operator.address);
  if (c.activeRound !== 0n) {
    throw new ApiError("RoundAlreadyActive", `round ${c.activeRound} is still in Funding`, 409, {
      activeRound: c.activeRound,
    });
  }
  const roundId = c.roundCounter + 1n;
  const [round] = await deriveRoundPda(cluster, roundId);
  const signature = await sendServerTransaction(rpc, relayer, [
    getOpenRoundInstruction({
      operator,
      payer: relayer,
      cluster,
      round,
      mint: c.mint,
      tokenProgram: c.tokenProgram,
      vault: await deriveVaultAddress(round, c.mint, c.tokenProgram),
      associatedTokenProgram: ATA_PROGRAM,
      systemProgram: SYSTEM_PROGRAM,
      solver,
      fundingWindowS: FUNDING_WINDOW_S,
      settleWindowS: SETTLE_WINDOW_S,
    }),
  ]);
  const r = (await fetchRound(rpc, round, { commitment: "confirmed" })).data;
  return {
    round,
    roundId,
    signature,
    cutoffTs: r.cutoffTs,
    fundingDeadline: r.fundingDeadline,
    settleDeadline: r.settleDeadline,
  };
}

export interface SettleDeps {
  rpc: ServerRpc;
  operator: Address;
  solver: KeyPairSigner;
  relayer: KeyPairSigner;
}

export interface SettleResult {
  round: Address;
  signature: Signature;
  fills: Fill[];
  closed: bigint;
  cashUsed: bigint;
  computeUnitLimit: number;
}

export async function settleSandboxRound(cluster: Address, roundId: bigint, deps: SettleDeps): Promise<SettleResult> {
  const { rpc, solver, relayer } = deps;
  await sandboxCluster(rpc, cluster, deps.operator);
  const [round] = await deriveRoundPda(cluster, roundId);
  let fetched;
  try {
    fetched = await fetchRoundSnapshot(rpc, round);
  } catch {
    throw new ApiError("NOT_FOUND", "round not found", 404);
  }
  if (fetched.round.state !== RoundState.Funding) {
    throw new ApiError("WrongPhase", "the round is not in Funding", 409);
  }
  if (fetched.round.solver !== solver.address) {
    throw new ApiError("NotSolver", "the round's solver is not the sandbox solver", 409);
  }

  // The same input the verify page rebuilds (plan 6c), solved and laid out by packages/solver.
  const { input, memberRoundOf } = buildSolverInput(fetched.snapshot);
  const result = solve(input);
  const args = toSettleArgs(result, input.invoices, memberRoundOf);
  const settle = getSettleRoundInstructionFromArgs({ solver, cluster, round }, args);

  // Measure, then send with SetComputeUnitLimit(measured × 1.3) and a small priority fee (plan 2).
  // The program's own checks (deadlines, budgets, ...) fail the measuring simulation with their names.
  const computeUnitLimit = await measureComputeUnitLimit(rpc, relayer, [settle], SERVER_CU_PRICE);
  const signature = await sendServerTransaction(rpc, relayer, [
    ...computeBudgetInstructions(computeUnitLimit, SERVER_CU_PRICE),
    settle,
  ]);
  return {
    round,
    signature,
    fills: result.fills,
    closed: result.closed,
    cashUsed: result.cashUsed,
    computeUnitLimit,
  };
}
