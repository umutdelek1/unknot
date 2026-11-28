// "Create new cluster": init_cluster on the server, five add_member (operator + admin signatures, relayer
// last), then nine of the ten demo invoices created with the seller's ops key and accepted with the debtor's ops
// key (plan section 6b). The tenth is left for the visitor to upload and accept on screen (demo.ts splitDemo).
// Every step is reported so the screen can show it.

import { english, type MessageKey, type MessageValue } from "../i18n.ts";
import type { Address } from "@solana/kit";
import { vatHash } from "@unknot/ubl";
import {
  deriveInvoicePda,
  deriveMemberPda,
  getAcceptInvoiceInstruction,
  getCreateInvoiceInstruction,
  newSandboxState,
  sandboxSigners,
  writeSandbox,
  type MemberSigners,
  type SandboxRole,
  type SandboxState,
} from "@unknot/client";
import { addMemberOnServer, createClusterOnServer } from "./api.ts";
import { splitDemo, type DemoData } from "./demo.ts";
import { noteInvoice, recordTx } from "./meta.ts";
import { sendRelayed, signAndRelay, toUiError, type TxContext } from "./tx.ts";
import { writeToken } from "./token.ts";

export type StepStatus = "pending" | "running" | "done" | "failed";

export interface SetupStep {
  id: string;
  label: string;
  labelKey: MessageKey;
  labelValues?: MessageValue[];
  status: StepStatus;
  signature?: string;
  /** Program error name or message when the step failed. */
  error?: string;
  /** The error is a program rejection (its SPEC name). */
  programError?: boolean;
}

const INVOICE_CONCURRENCY = 5;

export interface ClusterHandle {
  state: SandboxState;
  token: string;
  signers: Record<SandboxRole, MemberSigners>;
}

/** The step list shown before anything runs; labels come from the demo files. */
export function planSteps(demo: DemoData): SetupStep[] {
  const nameOf = new Map(demo.companies.map((c) => [c.vat, c.name]));
  return [
    { id: "cluster", label: "Create cluster", labelKey: "Create cluster", status: "pending" },
    ...demo.companies.map((c): SetupStep => ({ id: `member:${c.id}`, label: english("Register {0}", c.name), labelKey: "Register {0}", labelValues: [c.name], status: "pending" })),
    ...splitDemo(demo).setup.map(
      (inv, i): SetupStep => {
        const { invoiceNo, sellerVat, buyerVat } = inv.parsed;
        const labelValues = [invoiceNo, nameOf.get(sellerVat) ?? sellerVat, nameOf.get(buyerVat) ?? buyerVat];
        const labelKey = "Invoice {0}: {1} → {2}";
        return { id: `invoice:${i}`, label: english(labelKey, ...labelValues), labelKey, labelValues, status: "pending" };
      },
    ),
  ];
}

export async function createSandbox(
  ctx: TxContext,
  demo: DemoData,
  onSteps: (steps: SetupStep[]) => void,
  /** Called as soon as the cluster exists, so the screens can start reading it while members and invoices follow. */
  onCluster: (handle: ClusterHandle) => void,
): Promise<ClusterHandle> {
  const steps = planSteps(demo);
  const update = (id: string, patch: Partial<SetupStep>) => {
    const i = steps.findIndex((s) => s.id === id);
    steps[i] = { ...steps[i]!, ...patch };
    onSteps([...steps]);
  };
  const run = async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    update(id, { status: "running" });
    try {
      const out = await fn();
      update(id, { status: "done" });
      return out;
    } catch (e) {
      const ui = toUiError(e);
      update(id, { status: "failed", error: ui.text, programError: ui.program });
      throw e;
    }
  };
  onSteps([...steps]);

  // Fresh keys for every cluster; they only sign and never hold SOL.
  const keys = newSandboxState();
  const signers = await sandboxSigners(keys);

  const created = await run("cluster", () => createClusterOnServer());
  update("cluster", { signature: created.signature });
  const cluster = created.cluster;
  const state: SandboxState = { ...keys, cluster };
  writeSandbox(state);
  writeToken(cluster, created.token);
  recordTx(cluster, { kind: "cluster", ref: cluster, signature: created.signature, time: null });
  const handle: ClusterHandle = { state, token: created.token, signers };
  onCluster(handle);

  // add_member: operator signs on the server, the member's admin key here, the relayer last.
  await Promise.all(
    demo.companies.map((company) =>
      run(`member:${company.id}`, async () => {
        const s = signers[company.id];
        const built = await addMemberOnServer(created.token, {
          cluster,
          admin: s.admin.address,
          opsKey: s.ops.address,
          name: company.name,
          vat: company.vat,
        });
        const signature = await signAndRelay(ctx, built.transaction, s.admin);
        update(`member:${company.id}`, { signature });
        recordTx(cluster, { kind: "member", ref: built.member, signature, time: null });
      }),
    ),
  );

  // Invoices: seller creates, debtor accepts (two ops keys, one relayed transaction of two instructions).
  const memberOf = new Map<string, { role: SandboxRole; address: Address }>();
  for (const company of demo.companies) {
    const [address] = await deriveMemberPda(cluster, vatHash(company.vat));
    memberOf.set(company.vat, { role: company.id, address });
  }
  const toRegister = splitDemo(demo).setup;
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < toRegister.length; i = next++) {
      const inv = toRegister[i]!;
      await run(`invoice:${i}`, async () => {
        const seller = memberOf.get(inv.parsed.sellerVat);
        const debtor = memberOf.get(inv.parsed.buyerVat);
        if (!seller || !debtor) throw new Error(`${inv.file}: a party is not one of the demo companies`);
        const [invoice] = await deriveInvoicePda(cluster, seller.address, inv.parsed.invKey);
        const signature = await sendRelayed(ctx, [
          getCreateInvoiceInstruction({
            sellerOps: signers[seller.role].ops,
            payer: ctx.relayer,
            cluster,
            seller: seller.address,
            debtor: debtor.address,
            invoice,
            invKey: inv.parsed.invKey,
            amount: inv.parsed.amount,
            dueTs: inv.parsed.dueTs,
            ublHash: inv.parsed.ublHash,
          }),
          getAcceptInvoiceInstruction({ debtorOps: signers[debtor.role].ops, debtor: debtor.address, invoice }),
        ]);
        update(`invoice:${i}`, { signature });
        recordTx(cluster, { kind: "invoice", ref: invoice, signature, time: null });
        noteInvoice(cluster, invoice, {
          invoiceNo: inv.parsed.invoiceNo,
          fileSeller: inv.names.seller,
          fileBuyer: inv.names.buyer,
        });
      });
    }
  };
  // Every worker finishes its current step even when another one fails.
  const results = await Promise.allSettled(Array.from({ length: INVOICE_CONCURRENCY }, worker));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;

  return handle;
}
