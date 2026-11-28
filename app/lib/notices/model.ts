// What a settled round tells one member: every figure here is read from chain accounts and from the
// RoundSettled event of the settlement transaction, never typed in. The only text that does not come from
// chain is the invoice number (the chain keeps its hash); this browser's notes supply it, or it stays null.
// Relative imports only, so node:test can load this file.

import type { Address } from "@solana/kit";
import {
  RoundState,
  type Invoice,
  type Keyed,
  type Member,
  type MemberRound,
  type Round,
  type RoundSettledEvent,
} from "@unknot/client";
import { claimAmount, decodeFixed } from "../sandbox/derive.ts";

/** The settlement as read from chain: the event, the transaction that carried it and when it was confirmed. */
export interface SettlementFacts {
  round: Keyed<Round>;
  event: RoundSettledEvent;
  /** Signature of the settle_round transaction. */
  signature: string;
  /** Chain time of that transaction, unix seconds; null when the node did not report one. */
  settledAt: number | null;
  members: readonly Keyed<Member>[];
  invoices: readonly Keyed<Invoice>[];
  memberRounds: readonly Keyed<MemberRound>[];
  /** The invoice number this browser noted for an invoice address, if any. */
  invoiceNoOf: (invoice: Address) => string | null;
}

export type Role = "debtor" | "seller";

export interface Party {
  address: Address;
  name: string;
  vat: string;
}

/** One invoice the round closed (in whole or in part) in which the member is a party. */
export interface ClosedInvoice {
  invoice: Address;
  invoiceNo: string | null;
  role: Role;
  seller: Party;
  debtor: Party;
  /** The other party: the seller when the member is the debtor, and the other way round. */
  counterparty: Party;
  /** Outstanding before this settlement (event). */
  before: bigint;
  /** Closed by this settlement (event). */
  x: bigint;
  /** before − x. */
  remaining: bigint;
}

export interface MemberNotice {
  member: Party & { payoutOwner: Address };
  roundNo: bigint;
  rows: ClosedInvoice[];
  /** Sum of x over rows where the member is the debtor / the seller. */
  closedAsDebtor: bigint;
  closedAsSeller: bigint;
  /** From the member's MemberRound; null when the member has none. */
  budget: bigint | null;
  net: bigint | null;
  /** budget + net: what the member may take out. */
  takesOut: bigint | null;
}

const party = (m: Keyed<Member>): Party => ({ address: m.address, name: decodeFixed(m.data.name), vat: decodeFixed(m.data.vat) });

/** Every invoice of the event with x > 0, with both parties resolved from the cluster's members. */
export function closedInvoices(facts: SettlementFacts): Omit<ClosedInvoice, "role" | "counterparty">[] {
  const members = new Map(facts.members.map((m) => [m.address, party(m)]));
  const invoices = new Map(facts.invoices.map((i) => [i.address, i.data]));
  const out: Omit<ClosedInvoice, "role" | "counterparty">[] = [];
  for (const e of facts.event.invoices) {
    if (e.x <= 0n) continue;
    const inv = invoices.get(e.invoice);
    const seller = inv && members.get(inv.seller);
    const debtor = inv && members.get(inv.debtor);
    if (!seller || !debtor) continue; // not readable from chain: left out, never guessed
    out.push({ invoice: e.invoice, invoiceNo: facts.invoiceNoOf(e.invoice), seller, debtor, before: e.prevOutstanding, x: e.x, remaining: e.prevOutstanding - e.x });
  }
  return out;
}

/** The member's own view of the settlement. Null when the round is not settled. */
export function noticeFor(facts: SettlementFacts, member: Keyed<Member>): MemberNotice | null {
  if (facts.round.data.state !== RoundState.Settled) return null;
  const rows: ClosedInvoice[] = [];
  for (const c of closedInvoices(facts)) {
    if (c.debtor.address === member.address) rows.push({ ...c, role: "debtor", counterparty: c.seller });
    else if (c.seller.address === member.address) rows.push({ ...c, role: "seller", counterparty: c.debtor });
  }
  rows.sort((a, b) => (a.invoiceNo ?? a.invoice).localeCompare(b.invoiceNo ?? b.invoice, "en", { numeric: true }));
  const mr = facts.memberRounds.find((x) => x.data.member === member.address);
  let closedAsDebtor = 0n;
  let closedAsSeller = 0n;
  for (const r of rows) {
    if (r.role === "debtor") closedAsDebtor += r.x;
    else closedAsSeller += r.x;
  }
  return {
    member: { ...party(member), payoutOwner: member.data.payoutOwner },
    roundNo: facts.round.data.id,
    rows,
    closedAsDebtor,
    closedAsSeller,
    budget: mr ? mr.data.budget : null,
    net: mr ? mr.data.net : null,
    takesOut: mr ? claimAmount(facts.round.data, mr.data) : null,
  };
}
