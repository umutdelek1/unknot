// settle_round transaction for the sandbox solver (plan sections 2 and 6b).
// The server builds the solver input from chain itself; no x comes from the browser.

import {
  AccountRole,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getU32Encoder,
  getU64Encoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Address,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import { getSettleRoundInstruction, type SettlementPlan } from "@unknot/client";
import { COMPUTE_BUDGET_PROGRAM } from "./relay-policy.ts";

/** Limit used for the measuring simulation; the real one is measured × 1.3. */
export const SIMULATION_CU_LIMIT = 200_000;
/** Plan section 2: worst case measured 27,776 CU × 1.3, for when no measurement is available. */
export const FALLBACK_CU_LIMIT = 36_200;
/** Small devnet priority fee, micro-lamports per CU (plan section 2). */
export const CU_PRICE_MICRO_LAMPORTS = 10_000n;

export function computeUnitLimitIx(units: number): Instruction {
  const data = new Uint8Array(5);
  data[0] = 2;
  data.set(getU32Encoder().encode(units), 1);
  return { programAddress: COMPUTE_BUDGET_PROGRAM, data };
}

export function computeUnitPriceIx(microLamports: bigint): Instruction {
  const data = new Uint8Array(9);
  data[0] = 3;
  data.set(getU64Encoder().encode(microLamports), 1);
  return { programAddress: COMPUTE_BUDGET_PROGRAM, data };
}

/** Measured transaction CU × 1.3, rounded up. */
export function limitFromMeasurement(unitsConsumed: bigint | number | null | undefined): number {
  if (unitsConsumed === null || unitsConsumed === undefined) return FALLBACK_CU_LIMIT;
  const units = Number(unitsConsumed);
  if (!Number.isFinite(units) || units <= 0) return FALLBACK_CU_LIMIT;
  return Math.min(SIMULATION_CU_LIMIT, Math.ceil(units * 1.3));
}

export interface SettleTxInput {
  /** Only the settle arguments are used (the attack route builds them by hand). */
  plan: Pick<SettlementPlan, "args">;
  solver: KeyPairSigner;
  relayer: KeyPairSigner;
  cluster: Address;
  round: Address;
  blockhash: { blockhash: Blockhash; lastValidBlockHeight: bigint };
  cuLimit: number;
}

/** v0, no lookup tables: SetComputeUnitLimit, SetComputeUnitPrice, settle_round + remaining accounts. Relayer pays, solver signs. */
export async function buildSettleTransaction(input: SettleTxInput) {
  const { plan } = input;
  const settle = getSettleRoundInstruction({
    solver: input.solver,
    cluster: input.cluster,
    round: input.round,
    legs: plan.args.legs.map((l) => ({ debtorMr: l.debtorMrIndex, sellerMr: l.sellerMrIndex, x: l.x })),
  });
  // remaining_accounts: MemberRounds first, then invoices; both written, both ascending.
  const remaining = [...plan.args.memberRounds, ...plan.args.invoices].map((address) => ({
    address: address as Address,
    role: AccountRole.WRITABLE,
  }));
  const settleWithRemaining = { ...settle, accounts: [...settle.accounts, ...remaining] };
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(input.relayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(input.blockhash, m),
    (m) =>
      appendTransactionMessageInstructions(
        [computeUnitLimitIx(input.cuLimit), computeUnitPriceIx(CU_PRICE_MICRO_LAMPORTS), settleWithRemaining],
        m,
      ),
  );
  return signTransactionMessageWithSigners(message);
}
