// Fraud desk (DESIGN §7.10, SPEC "Saldırı paneli"): four real attempts against the round, each one a real
// transaction that the program refuses.
//
//   claim       the destination is the attacker's account, not the member's payout account   → WrongPayoutAccount
//   overbudget  a settle the solver key signs (server route) that spends more than was put in → BudgetDeficit
//   ineligible  a settle that carries an invoice accepted inside the eligibility delay        → NotYetEligible
//   duplicate   create_invoice with a number that is already registered                       → DuplicateInvoice
//
// Every attempt is simulated first (the relayer / the attack route); with `record` the rejected transaction is then
// also sent, so it has an Explorer link. A rejected transaction changes nothing: `roundFigures` lets the screen show it.

import type { MessageKey } from "../i18n.ts";
import type { Address } from "@solana/kit";
import { invKey, ublHash } from "@unknot/ubl";
import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  deriveAta,
  deriveInvoicePda,
  deriveMemberRoundPda,
  deriveVaultAddress,
  getAcceptInvoiceInstruction,
  getClaimInstruction,
  getCreateInvoiceInstruction,
  fetchMaybeInvoice,
  getVetoInvoiceInstruction,
  InvoiceStatus,
  type Invoice,
  type Keyed,
  type Member,
  type MemberSigners,
  type SandboxRole,
} from "@unknot/client";
import { attackOnServer } from "./api.ts";
import { chainNow, type ChainView } from "./chain.ts";
import type { RoundPhase } from "./derive.ts";
import { noteInvoice, readMeta, recordTx } from "./meta.ts";
import { relayAttack, sendRelayed, type TxContext } from "./tx.ts";
import { signersOf } from "./invoices.ts";

export type AttackId = "claim" | "overbudget" | "ineligible" | "duplicate";

export interface AttackInfo {
  id: AttackId;
  /** One sentence, the row's title (SPEC demo flow). */
  title: MessageKey;
  /** What the button does, in a few words. */
  action: MessageKey;
  /** Why the program refuses, shown with the result. */
  explanation: Partial<Record<string, MessageKey>>;
}

/** The four attempts, in the order of the demo (SPEC "Demo akışı", step 4). */
export const ATTACKS: readonly AttackInfo[] = [
  {
    id: "claim",
    title: "Steal another member's payout",
    action: "Claim",
    explanation: { WrongPayoutAccount: "Payouts go only to the earner's own account." },
  },
  {
    id: "overbudget",
    title: "Settle over budget",
    action: "Settle",
    explanation: { BudgetDeficit: "No settlement may exceed a member's budget." },
  },
  {
    id: "ineligible",
    title: "Sneak in an ineligible invoice",
    action: "Sneak in",
    explanation: { NotYetEligible: "New invoices wait out the veto delay." },
  },
  {
    id: "duplicate",
    title: "Register the same invoice number twice",
    action: "Register",
    explanation: { DuplicateInvoice: "This invoice number is already in use." },
  },
];

export interface AttackWindow {
  phase: RoundPhase | null;
  /** The settle deadline has not passed yet. */
  settleWindowOpen: boolean;
  /** The victim of "claim" (company L) has a MemberRound in this round and has not claimed it. */
  victimUnclaimed: boolean;
}

/**
 * When an attempt can show the error it is meant to show (plan 1.4: the time checks come first). All four open once
 * funding has closed, inside the settle window. Stealing a payout also stays open after the settlement, until the
 * victim has claimed: that is when there is a payout to steal (SPEC demo step 5, L's €13,500). claim checks the
 * destination before the phase, so it answers WrongPayoutAccount in either phase.
 */
export function attackAvailable(id: AttackId, w: AttackWindow): boolean {
  if (w.phase === "closed-funding") return w.settleWindowOpen;
  return id === "claim" && w.phase === "settled" && w.victimUnclaimed;
}

export interface RoundFigures {
  /** Σ budgets deposited (Round.total_budget). */
  budgets: bigint;
  /** Σx closed so far (Round.total_x). */
  closed: bigint;
  /** Every number a rejected transaction must leave alone: round, MemberRounds and the invoices that existed before. */
  digest: string;
}

/**
 * The round's numbers as read from chain, for the "nothing changed" proof. `known` limits the invoices to the ones that
 * existed before the attempt (an attacker's own setup, like the fake invoice, is not what the program refused).
 */
export function roundFigures(view: ChainView, known: ReadonlySet<string>): RoundFigures | null {
  const round = view.round;
  if (!round) return null;
  const digest = JSON.stringify({
    round: [round.data.state, round.data.totalBudget, round.data.totalX, round.data.cutoffTs].map(String),
    memberRounds: view.memberRounds
      .map((mr) => [mr.address, mr.data.budget, mr.data.net, mr.data.claimed].map(String))
      .sort(),
    invoices: view.invoices
      .filter((i) => known.has(i.address))
      .map((i) => [i.address, i.data.outstanding, i.data.status].map(String))
      .sort(),
  });
  return { budgets: round.data.totalBudget, closed: round.data.totalX, digest };
}

export interface AttackOutcome {
  /** SPEC error name the program answered with. */
  error: string;
  /** Explorer signature when the rejected transaction was recorded on chain, else null ("Simulated"). */
  signature: string | null;
  /** Free-text notes about the setup (the fake invoice and its veto). */
  note: string | null;
}

export interface AttackContext {
  tx: TxContext;
  token: string;
  view: ChainView;
  signers: Record<SandboxRole, MemberSigners>;
  record: boolean;
}

const roleMember = (view: ChainView, signers: Record<SandboxRole, MemberSigners>, role: SandboxRole): Keyed<Member> => {
  const m = view.members.find((x) => x.data.opsKey === signers[role].ops.address);
  if (!m) throw new Error(`This browser does not hold the keys of company ${role}.`);
  return m;
};

/** S2 tries to send L's payout to S2's own account. */
export async function attackClaim(c: AttackContext): Promise<AttackOutcome> {
  const { view } = c;
  const round = view.round;
  if (!round) throw new Error("There is no round to attack.");
  const attacker = roleMember(view, c.signers, "S2");
  const victim = roleMember(view, c.signers, "L");
  const { mint, tokenProgram } = view.cluster.data;
  const [destination] = await deriveAta(attacker.data.payoutOwner, mint, tokenProgram);
  const [memberRound] = await deriveMemberRoundPda(round.address, victim.address);
  const vault = await deriveVaultAddress(round.address, mint, tokenProgram);
  const out = await relayAttack(
    c.tx,
    [
      getClaimInstruction({
        destination,
        member: victim.address,
        payoutOwner: victim.data.payoutOwner,
        cluster: view.clusterAddress,
        round: round.address,
        memberRound,
        vault,
        mint,
        tokenProgram,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
        payer: c.tx.relayer,
      }),
    ],
    c.record,
  );
  return { ...out, note: null };
}

/** A settle signed by the solver key (server route): more cash out than the budgets that were put in. */
export async function attackOverBudget(c: AttackContext): Promise<AttackOutcome> {
  const round = c.view.round;
  if (!round) throw new Error("There is no round to attack.");
  const r = await attackOnServer(c.token, { cluster: c.view.clusterAddress, round: round.address, scenario: "overbudget", record: c.record });
  return { error: r.error, signature: r.signature, note: null };
}

const DAY = 86_400;

/**
 * The fake invoice falls due this many days after the attempt. settle_round checks eligibility before the due date, so
 * the attempt still answers NotYetEligible; and should the veto miss its 15 s window, the invoice is not due in any
 * later round of the demo, so the honest solver leaves it out ("not due") and the program would refuse it (NotDue).
 */
export const FAKE_INVOICE_DUE_DAYS = 400;

/** Due date of the fake invoice: midnight UTC, FAKE_INVOICE_DUE_DAYS after `now` (a due date is a day). */
export function fakeInvoiceDueTs(now: number): bigint {
  return BigInt(Math.floor(now / DAY) * DAY + FAKE_INVOICE_DUE_DAYS * DAY);
}

/**
 * Sends the veto up to `attempts` times. A failed send may still have landed (a lost answer), so the chain is asked
 * after each failure; true once the invoice is Vetoed.
 */
export async function vetoUntilDone(veto: () => Promise<unknown>, isVetoed: () => Promise<boolean>, attempts = 3): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    try {
      await veto();
      return true;
    } catch {
      if (await isVetoed().catch(() => false)) return true;
    }
  }
  return false;
}

/** An invoice the delay still keeps out of this round and nobody has vetoed yet. */
function ineligibleInvoice(view: ChainView): Keyed<Invoice> | null {
  const round = view.round?.data;
  if (!round) return null;
  const delay = view.cluster.data.eligibilityDelayS;
  return (
    view.invoices.find(
      (i) => i.data.status === InvoiceStatus.Accepted && i.data.outstanding > 0n && i.data.acceptedAt + delay > round.cutoffTs,
    ) ?? null
  );
}

/**
 * "A stolen key": S2's and M's operating keys fabricate a debt and accept it, after the round opened. The solver key then
 * signs a settle with that invoice (server route) and the program refuses it. Afterwards M's admin vetoes the fake
 * invoice, inside the delay, as the real defence would; if the veto window has closed the invoice just stays ineligible.
 */
export async function attackIneligible(c: AttackContext): Promise<AttackOutcome> {
  const { view } = c;
  const round = view.round;
  if (!round) throw new Error("There is no round to attack.");
  const now = chainNow(view);
  if (now === null) throw new Error("The chain clock is unknown.");

  let fakeAddress: Address | null = ineligibleInvoice(view)?.address ?? null;
  let created = false;
  const seller = roleMember(view, c.signers, "S2");
  const debtor = roleMember(view, c.signers, "M");
  if (!fakeAddress) {
    const number = `SIM-FAKE-${round.data.id}-${Date.now().toString(36).toUpperCase()}`;
    const key = invKey(number, new Date(now * 1000).getUTCFullYear());
    const [invoice] = await deriveInvoicePda(view.clusterAddress, seller.address, key);
    const dueTs = fakeInvoiceDueTs(now);
    const signature = await sendRelayed(c.tx, [
      getCreateInvoiceInstruction({
        sellerOps: c.signers.S2.ops,
        payer: c.tx.relayer,
        cluster: view.clusterAddress,
        seller: seller.address,
        debtor: debtor.address,
        invoice,
        invKey: key,
        amount: 5_000_000_000n,
        dueTs,
        ublHash: ublHash(new TextEncoder().encode(`Unknot simulation: fake invoice ${number}`)),
      }),
      getAcceptInvoiceInstruction({ debtorOps: c.signers.M.ops, debtor: debtor.address, invoice }),
    ]);
    recordTx(view.clusterAddress, { kind: "invoice", ref: invoice, signature, time: null });
    noteInvoice(view.clusterAddress, invoice, { invoiceNo: number, fileSeller: null, fileBuyer: null });
    fakeAddress = invoice;
    created = true;
  }

  let result: AttackOutcome;
  let vetoed = false;
  try {
    const r = await attackOnServer(c.token, { cluster: view.clusterAddress, round: round.address, scenario: "ineligible", record: c.record });
    result = { error: r.error, signature: r.signature, note: null };
  } finally {
    if (created && fakeAddress) {
      // The defence: the debtor's admin vetoes the fake invoice inside the delay. Best effort, never hides the result.
      const invoice = fakeAddress;
      vetoed = await vetoUntilDone(
        () =>
          sendRelayed(c.tx, [
            getVetoInvoiceInstruction({ debtorAdmin: c.signers.M.admin, debtor: debtor.address, invoice, cluster: view.clusterAddress }),
          ]),
        async () => {
          const account = await fetchMaybeInvoice(c.tx.rpc, invoice, { commitment: "confirmed" });
          return account.exists && account.data.status === InvoiceStatus.Vetoed;
        },
      );
    }
  }
  const note = !created
    ? "An invoice inside the delay was already on the ledger."
    : vetoed
      ? "Fake invoice, vetoed by its debtor."
      : "Fake invoice; the veto window had already closed. It is not due for a year, so no round of this demo can close it.";
  return { ...result, note };
}
/** create_invoice again with the very same invoice (same seller, same key): the address is already in use. */
export async function attackDuplicate(c: AttackContext): Promise<AttackOutcome> {
  const { view } = c;
  const original = view.invoices.find((i) => i.data.status === InvoiceStatus.Accepted);
  if (!original) throw new Error("There is no registered invoice to register twice.");
  const seller = view.members.find((m) => m.address === original.data.seller);
  const s = seller ? signersOf(seller, c.signers) : null;
  if (!seller || !s) throw new Error("This browser does not hold the keys of that invoice's seller.");
  const out = await relayAttack(
    c.tx,
    [
      getCreateInvoiceInstruction({
        sellerOps: s.ops,
        payer: c.tx.relayer,
        cluster: view.clusterAddress,
        seller: seller.address,
        debtor: original.data.debtor,
        invoice: original.address,
        invKey: original.data.invKey,
        amount: original.data.amount,
        dueTs: original.data.dueTs,
        ublHash: original.data.ublHash,
      }),
    ],
    c.record,
  );
  const number = readMeta(view.clusterAddress)?.invoices[original.address]?.invoiceNo;
  return { ...out, note: number ? `${number} again, same seller.` : "An invoice that is already registered, again." };
}

export const RUN: Record<AttackId, (c: AttackContext) => Promise<AttackOutcome>> = {
  claim: attackClaim,
  overbudget: attackOverBudget,
  ineligible: attackIneligible,
  duplicate: attackDuplicate,
};
