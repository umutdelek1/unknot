// Turns a solver result into the arguments of the settle_round instruction.
//
// settle_round (docs/SPEC.md, Talimatlar #7) takes:
//   remaining_accounts = [MemberRound..., Invoice...], each list strictly ascending by address bytes
//   data = one (debtor_mr_index, seller_mr_index, x) leg per invoice, in invoice order,
//          where the indices point into the MemberRound list.

import { compareAddresses } from "./base58.ts";
import type { Address, SolverInvoice, SolverResult } from "./solver.ts";

export interface SettleLeg {
  debtorMrIndex: number;
  sellerMrIndex: number;
  /** 6-decimal base units, > 0, cent multiple. */
  x: bigint;
}

export interface SettleArgs {
  /** MemberRound addresses for remaining_accounts, ascending by address bytes. */
  memberRounds: Address[];
  /** Invoice addresses for remaining_accounts, ascending by address bytes. */
  invoices: Address[];
  /** One leg per entry of `invoices`, same order. */
  legs: SettleLeg[];
}

/**
 * @param result      output of `solve`
 * @param invoices    the invoices given to `solve` (to look up debtor and seller)
 * @param memberRound maps a Member address to its MemberRound address for this round
 */
export function toSettleArgs(
  result: SolverResult,
  invoices: SolverInvoice[],
  memberRound: (member: Address) => Address,
): SettleArgs {
  const byAddress = new Map(invoices.map((inv) => [inv.address, inv]));
  const fills = [...result.fills].sort((a, b) => compareAddresses(a.invoice, b.invoice));

  const mrOf = new Map<Address, Address>(); // member -> MemberRound
  for (const f of fills) {
    const inv = byAddress.get(f.invoice);
    if (!inv) throw new Error(`fill references unknown invoice ${f.invoice}`);
    for (const m of [inv.debtor, inv.seller]) if (!mrOf.has(m)) mrOf.set(m, memberRound(m));
  }
  const memberRounds = [...new Set(mrOf.values())].sort(compareAddresses);
  if (memberRounds.length !== mrOf.size) throw new Error("two members map to the same MemberRound");
  const pos = new Map(memberRounds.map((a, i) => [a, i]));

  const legs = fills.map((f) => {
    const inv = byAddress.get(f.invoice) as SolverInvoice;
    return {
      debtorMrIndex: pos.get(mrOf.get(inv.debtor) as Address) as number,
      sellerMrIndex: pos.get(mrOf.get(inv.seller) as Address) as number,
      x: f.x,
    };
  });
  return { memberRounds, invoices: fills.map((f) => f.invoice), legs };
}
