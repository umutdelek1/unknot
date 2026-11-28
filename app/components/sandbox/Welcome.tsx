"use client";

import { useT } from "@/components/LanguageProvider";

// What the cluster screen says before any cluster exists: what Unknot does, the three steps of the demo and what the
// numbers are. Left-aligned, on ledger lines (DESIGN §2, §7.12, §11: no centred hero, no row of feature cards).
// The counts come from the demo manifest; nothing here is a figure of its own.

import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { WelcomeKnot } from "./WelcomeKnot";
import { loadDemoCounts } from "@/lib/sandbox/demo";

export function Welcome({ onCreate, creating, disabled, waiting }: { onCreate: () => void; creating: boolean; disabled: boolean; waiting: boolean }) {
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
    <section aria-labelledby="welcome-h" className="max-w-[46rem]" data-testid="welcome">
      <div className="flex items-center gap-4 sm:gap-6">
        <WelcomeKnot />
        <h1 id="welcome-h" className="font-serif text-h1 opsz-display">{t("Untie supply-chain debt.")}</h1>
      </div>
      <p className="mt-3 text-body text-ink-muted">
        {t("Companies along a supply chain owe each other money in loops. Unknot sets their accepted invoices off against each other, so only the difference has to move, and a Solana program checks every settlement.")}
      </p>

      <ol className="mt-8 border-b border-rule" aria-label={t("How to try it")} data-testid="welcome-steps">
        {steps.map(([numeral, title, copy]) => (
          <li key={numeral} className="grid grid-cols-[3rem_1fr] gap-x-4 border-t border-rule py-4">
            <span className="font-serif text-h2 text-ink" aria-hidden="true">{numeral}</span>
            <div>
              <h2 className="text-h3 font-semibold">{title}</h2>
              <p className="mt-1 text-body text-ink-muted">{copy}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
        <Button onClick={onCreate} loading={creating ? "confirming" : null} disabled={disabled}>
          {t("Create new cluster")}
        </Button>
        {waiting && !creating && <p className="text-small text-ink-muted" role="status">{t("Connecting to the server…")}</p>}
      </div>

      <p className="mt-6 border-l-2 border-rule-strong pl-4 text-small text-ink-muted" data-testid="welcome-note">
        {t("This runs on Solana devnet with a test token. Every figure on screen is read from the chain; where it cannot be read, you see a dash.")}
      </p>
    </section>
  );
}
