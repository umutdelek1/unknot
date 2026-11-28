// Upload and accept (SPEC "Fatura yükleme"): an XML dropped by the seller becomes create_invoice, signed
// with the seller's ops key; the debtor's view reads amount, due date and the seller's name from chain.

import { english, type MessageKey, type MessageValue } from "../i18n.ts";
import type { Address } from "@solana/kit";
import { freeTextNames, parseUbl, UblError, vatHash, type ParsedInvoice } from "@unknot/ubl";
import {
  deriveInvoicePda,
  getAcceptInvoiceInstruction,
  getCreateInvoiceInstruction,
  type Invoice,
  type Keyed,
  type Member,
  type MemberSigners,
  type SandboxRole,
} from "@unknot/client";
import { hex, memberName } from "./derive.ts";
import { noteInvoice, recordTx } from "./meta.ts";
import { sendRelayed, type TxContext } from "./tx.ts";

export class UploadError extends Error {
  readonly key: MessageKey;
  readonly values: MessageValue[];

  constructor(key: MessageKey, values: MessageValue[] = [], detail?: string) {
    super(detail ?? english(key, ...values));
    this.key = key;
    this.values = values;
  }
}

export interface UploadPlan {
  parsed: ParsedInvoice;
  /** Names as the file writes them: free text, unverified. */
  fileNames: { seller: string | null; buyer: string | null };
  seller: Keyed<Member>;
  debtor: Keyed<Member>;
  invoice: Address;
  /** The invoice address already exists on chain: the program would refuse with DuplicateInvoice. */
  duplicate: boolean;
}

/** Parses the file and finds both parties among the cluster's members (by VAT hash, as the program does). */
export async function planUpload(
  bytes: Uint8Array,
  cluster: Address,
  members: readonly Keyed<Member>[],
  invoices: readonly Keyed<Invoice>[],
): Promise<UploadPlan> {
  let parsed;
  try {
    parsed = parseUbl(bytes);
  } catch (e) {
    throw new UploadError("This file could not be read as a Peppol BIS 3 UBL invoice.", [], e instanceof UblError ? e.message : undefined);
  }
  if (parsed.kind !== "invoice") throw new UploadError("This is a credit note. Only invoices can be created for now.");
  const find = (hash: Uint8Array) => members.find((m) => hex(m.data.vatHash) === hex(hash));
  const seller = find(vatHash(parsed.sellerVat));
  const debtor = find(vatHash(parsed.buyerVat));
  if (!seller) throw new UploadError("Seller {0} is not a member of this cluster.", [parsed.sellerVat]);
  if (!debtor) throw new UploadError("Buyer {0} is not a member of this cluster.", [parsed.buyerVat]);
  const [invoice] = await deriveInvoicePda(cluster, seller.address, parsed.invKey);
  return {
    parsed,
    fileNames: freeTextNames(bytes),
    seller,
    debtor,
    invoice,
    duplicate: invoices.some((i) => i.address === invoice),
  };
}

/** The signers whose ops key matches a member (the browser holds every demo company's keys). */
export function signersOf(
  member: Keyed<Member>,
  signers: Record<SandboxRole, MemberSigners> | null,
): MemberSigners | null {
  if (!signers) return null;
  return Object.values(signers).find((s) => s.ops.address === member.data.opsKey) ?? null;
}

export async function createInvoice(ctx: TxContext, cluster: Address, plan: UploadPlan, signers: MemberSigners): Promise<string> {
  const { parsed } = plan;
  const signature = await sendRelayed(ctx, [
    getCreateInvoiceInstruction({
      sellerOps: signers.ops,
      payer: ctx.relayer,
      cluster,
      seller: plan.seller.address,
      debtor: plan.debtor.address,
      invoice: plan.invoice,
      invKey: parsed.invKey,
      amount: parsed.amount,
      dueTs: parsed.dueTs,
      ublHash: parsed.ublHash,
    }),
  ]);
  recordTx(cluster, { kind: "invoice", ref: plan.invoice, signature, time: null });
  noteInvoice(cluster, plan.invoice, {
    invoiceNo: parsed.invoiceNo,
    fileSeller: plan.fileNames.seller,
    fileBuyer: plan.fileNames.buyer,
  });
  return signature;
}

export async function acceptInvoice(
  ctx: TxContext,
  cluster: Address,
  invoice: Keyed<Invoice>,
  debtor: Keyed<Member>,
  signers: MemberSigners,
): Promise<string> {
  const signature = await sendRelayed(ctx, [
    getAcceptInvoiceInstruction({ debtorOps: signers.ops, debtor: debtor.address, invoice: invoice.address }),
  ]);
  recordTx(cluster, { kind: "invoice", ref: invoice.address, signature, time: null });
  return signature;
}

/** What the debtor sees about the seller: the name the operator wrote on chain, never the file's text. */
export function sellerNameOnChain(invoice: Invoice, members: readonly Keyed<Member>[]): string | null {
  const m = members.find((x) => x.address === invoice.seller);
  return m ? memberName(m.data) : null;
}
