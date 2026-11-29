"use client";

import { useT } from "@/components/LanguageProvider";

// What the cluster screen says before any cluster exists. PLAN D.1: one sheet on the desk, left-aligned: the headline,
// one sentence, the total of the demo invoices (read from the demo manifest and labelled as a preview), the one green
// button and, on the right, the rope graph of the demo files, which settles out of a knot. The I/II/III guide runs compact underneath. No centred hero, no row
// of feature cards. The counts and the total come from the demo files; nothing here is a figure of its own.

import { useEffect, useState } from "react";
import { Button, Figure, Sheet } from "@/components/ui";
import { WelcomeGraph } from "./WelcomeGraph";
import { loadDemoCounts, type DemoData } from "@/lib/sandbox/demo";

export function Welcome({
  onCreate,
  creating,
  disabled,
  waiting,
  preview,
  demo,
}: {
  onCreate: () => void;
  creating: boolean;
  disabled: boolean;
  waiting: boolean;
  /** Sum and count of the demo invoices as parsed from the demo files; `null` until they are read. */
  preview: { total: bigint; count: number } | null;
  /** The parsed demo files: the preview graph is drawn from them. `null` until they are read (the graph's box is reserved). */
  demo: DemoData | null;
}) {
  const t = useT();
  const [counts, setCounts] = useState<{ companies: number; invoices: number } | null>(null);
  useEffect(() => {
    let live = true;
    loadDemoCounts().then((c) => live && setCounts(c), () => {});
    return () => {
      live = false;
    };
  }, []);

  const steps = [
    ["I.", t("Create new cluster"), counts
      ? t("Registers {0} companies and {1} of the {2} Peppol BIS 3 UBL compatible invoices on-chain. You upload the last one, and its debtor accepts it.",
          counts.companies, counts.invoices - 1, counts.invoices)
      : t("Registers the demo companies and their Peppol BIS 3 UBL compatible invoices on-chain. You upload the last one, and its debtor accepts it.")],
    ["II.", t("Round 1"), t("Open a round and settle once. Every loop of debt that nets out is closed in one transaction, with no cash at all.")],
    ["III.", t("Round 2 + Fraud desk"), t("Members bring a small budget and the solver closes more. Then try to break the round: the program refuses, and says why.")],
  ];

  return (
    <Sheet stack={2} pad="lg" className="max-lg:pb-5 lg:pb-8" aria-labelledby="welcome-h" data-testid="welcome">
      <div className="grid grid-cols-1 items-center gap-x-6 gap-y-6 lg:grid-cols-12">
        <div className="order-2 max-w-[34rem] lg:order-1 lg:col-span-6">
          <h1
            id="welcome-h"
            className="font-serif text-title opsz-144 text-balance max-[1360px]:text-[3.5rem] max-[1360px]:leading-[3.5rem] max-md:text-[2.5rem] max-md:leading-[2.75rem]"
          >
            {t("Untie supply-chain debt.").split(" ").map((word, i) => (
              <span key={i} className={word.includes("-") ? "whitespace-nowrap" : undefined}>{i > 0 && " "}{word}</span>
            ))}
          </h1>
          <p className="mt-5 text-lead text-ink-muted">
            {t("Unknot sets accepted supply-chain invoices off against each other, so only the difference has to move, and a Solana program checks every settlement.")}
          </p>

          <div className="mt-6" data-testid="welcome-preview">
            <p className="text-label text-ink-muted">{t("Preview · demo invoices")}</p>
            <Figure units={preview?.total ?? null} size="sm" as="p" testId="welcome-preview-total" />
            <p className="mt-2 min-h-5 text-small text-ink-muted">
              {preview ? t("across {0} Peppol BIS 3 UBL compatible invoices. Nothing is on-chain yet.", preview.count) : null}
            </p>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
            <Button onClick={onCreate} loading={creating ? "confirming" : null} disabled={disabled}>
              {t("Create new cluster")}
            </Button>
            <p className="min-h-5 min-w-[14rem] text-small text-ink-muted" role="status">
              {waiting && !creating ? t("Connecting to the server…") : null}
            </p>
          </div>
        </div>
        <div className="order-1 lg:order-2 lg:col-span-6">
          <WelcomeGraph demo={demo} />
        </div>
      </div>

      <ol className="mt-6 grid grid-cols-1 border-t border-rule lg:grid-cols-3 lg:gap-x-8" aria-label={t("How to try it")} data-testid="welcome-steps">
        {steps.map(([numeral, title, copy]) => (
          <li key={numeral} className="grid grid-cols-[2.5rem_1fr] gap-x-4 border-b border-rule py-3 lg:border-b-0">
            <span className="font-serif text-h2 text-ink" aria-hidden="true">{numeral}</span>
            <div>
              <h2 className="text-h3">{title}</h2>
              <p className="mt-1 text-small text-ink-muted">{copy}</p>
            </div>
          </li>
        ))}
      </ol>

      <p className="mt-2 border-l-2 border-rule-strong pl-4 text-small text-ink-muted" data-testid="welcome-note">
        {t("This runs on Solana devnet with a test token. The preview comes from the demo files; once the cluster exists, every figure is read from the chain, and where it cannot be read, you see a dash.")}
      </p>
    </Sheet>
  );
}
