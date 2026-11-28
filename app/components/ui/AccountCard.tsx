"use client";

import { useT } from "@/components/LanguageProvider";

import { EM_DASH, formatUnits } from "@/lib/format";
import { cx } from "@/lib/cx";
import { Monogram } from "./Monogram";

// DESIGN §7.2. A company's account: monogram seal, name, VAT number and a three-line ledger.
// No icons. Net is green when positive, ink when negative.

export interface AccountCardProps {
  name: string;
  /** VAT number, e.g. "BE0471382683". `null` prints "—". */
  vat: string | null;
  /** What the company owes / is owed, in 6-decimal units. `null` = could not be read. */
  owes: bigint | null;
  owed: bigint | null;
  className?: string;
}

export function AccountCard({ name, vat, owes, owed, className }: AccountCardProps) {
  const t = useT();
  const net = owes !== null && owed !== null ? owed - owes : null;
  const netTone = net === null ? "text-ink-faint" : net > 0n ? "text-green-ink" : "text-ink";

  return (
    <article className={cx("rounded-card border border-rule bg-paper-raised p-5 shadow-slip", className)}>
      <div className="flex items-start gap-3">
        <Monogram name={name} className="size-9! text-small!" />
        <div className="min-w-0">
          {/* Two lines are reserved, so a long name is never cut to one letter. */}
          <h3 className="line-clamp-2 min-h-10 text-[15px] leading-5 font-semibold" title={name}>{name}</h3>
          <p className="truncate font-mono text-mono-small text-ink-muted">{vat ?? EM_DASH}</p>
        </div>
      </div>
      <dl className="mt-3 text-small">
        <Row label={t("Owes")} value={owes === null ? EM_DASH : formatUnits(owes)} tone={owes === null ? "text-ink-faint" : "text-ink"} />
        <Row label={t("Owed")} value={owed === null ? EM_DASH : formatUnits(owed)} tone={owed === null ? "text-ink-faint" : "text-ink"} />
        <Row label={t("Net")} value={formatUnits(net)} tone={netTone} strong />
      </dl>
    </article>
  );
}

function Row({ label, value, tone, strong }: { label: string; value: string; tone: string; strong?: boolean }) {
  return (
    <div className={cx("flex h-8 items-center justify-between border-t", strong ? "border-rule-strong" : "border-rule")}>
      <dt className="text-ink-muted">{label}</dt>
      <dd className={cx("min-w-[9ch] text-right font-mono text-mono tabular-nums", tone)}>{value}</dd>
    </div>
  );
}
