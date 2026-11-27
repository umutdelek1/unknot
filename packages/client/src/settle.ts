// settle_round with its remaining accounts. The generated builder only knows the
// three named accounts; settle_round also takes [MemberRound..., Invoice...]
// (writable, strictly ascending) and one leg per invoice. `toSettleArgs` in
// @unknot/solver produces exactly that shape.

import { AccountRole, type Address, type Instruction, type TransactionSigner } from "@solana/kit";
import type { SettleArgs } from "@unknot/solver";
import { getSettleRoundInstruction } from "./generated/index.ts";

export interface SettleRoundAccounts {
  solver: TransactionSigner;
  cluster: Address;
  round: Address;
}

/** The settle_round instruction for `args` (MemberRounds, then invoices, all writable). */
export function getSettleRoundInstructionFromArgs(accounts: SettleRoundAccounts, args: SettleArgs): Instruction {
  if (args.legs.length !== args.invoices.length) throw new Error("one leg per invoice");
  const base = getSettleRoundInstruction({
    ...accounts,
    legs: args.legs.map((l) => ({ debtorMr: l.debtorMrIndex, sellerMr: l.sellerMrIndex, x: l.x })),
  });
  const remaining = [...args.memberRounds, ...args.invoices].map((address) => ({
    address: address as Address,
    role: AccountRole.WRITABLE,
  }));
  return { ...base, accounts: [...base.accounts, ...remaining] };
}
