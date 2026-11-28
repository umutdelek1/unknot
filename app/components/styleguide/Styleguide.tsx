"use client";

import { useT } from "@/components/LanguageProvider";
import { isMessageKey, type MessageKey } from "@/lib/i18n";

import { useEffect, useState, type ReactNode } from "react";
import {
  AccountCard,
  Button,
  EmptyState,
  InvoiceSlip,
  LedgerTable,
  LoadingLedger,
  Logo,
  Masthead,
  Monogram,
  Figure,
  RoundRail,
  Sheet,
  RpcNotice,
  Stamp,
  UblIntake,
  type ButtonProps,
  type InvoiceStatus,
  type LedgerRow,
} from "@/components/ui";
import { EM_DASH, formatUnits } from "@/lib/format";
import { SAMPLE_ACCOUNTS, SAMPLE_HASH, SAMPLE_LEDGER, SAMPLE_SLIPS } from "./sample";

// /styleguide (development only). Every component of DESIGN.md §7 with sample data.
// Rope graph (§7.8) and liquidity slider (§7.9) are not part of this step.

const COLORS: Array<{ name: string; swatch: string; use: MessageKey }> = [
  { name: "desk", swatch: "bg-desk", use: "The desk, page ground" },
  { name: "desk-deep", swatch: "bg-desk-deep", use: "Under the masthead, sheet edges" },
  { name: "paper", swatch: "bg-paper", use: "Sheets" },
  { name: "paper-raised", swatch: "bg-paper-raised", use: "Slips, cards, tables" },
  { name: "paper-sunk", swatch: "bg-paper-sunk", use: "Selected row, input ground" },
  { name: "paper-edge-1", swatch: "bg-paper-edge-1", use: "Stacked sheets under a sheet" },
  { name: "rule", swatch: "bg-rule", use: "Hairlines, ledger rows" },
  { name: "rule-strong", swatch: "bg-rule-strong", use: "Header underline, borders" },
  { name: "rule-blue", swatch: "bg-rule-blue", use: "Ledger row ruling" },
  { name: "margin-red", swatch: "bg-margin-red/45", use: "Ledger margin line" },
  { name: "ink", swatch: "bg-ink", use: "Text, figures" },
  { name: "ink-muted", swatch: "bg-ink-muted", use: "Secondary text" },
  { name: "ink-faint", swatch: "bg-ink-faint", use: "Helper text, “—”" },
  { name: "green-ink", swatch: "bg-green-ink", use: "The one accent" },
  { name: "green-wash", swatch: "bg-green-wash", use: "Settled row" },
  { name: "stamp-red", swatch: "bg-stamp-red", use: "Program rejection only" },
  { name: "red-wash", swatch: "bg-red-wash", use: "Rejected row" },
  { name: "amber-ink", swatch: "bg-amber-ink", use: "Pending, countdown" },
];

const TYPE_ROWS: Array<{ token: string; spec: string; className: string; sample: string }> = [
  { token: "figure-hero", spec: "112 / 104 · Fraunces 600", className: "font-serif text-figure-hero opsz-144 figures", sample: "€199,000" },
  { token: "figure", spec: "88 / 88 · Fraunces 600", className: "font-serif text-figure opsz-144 figures", sample: "€37,900" },
  { token: "figure-sm", spec: "54 / 60 · Fraunces 600", className: "font-serif text-figure-sm opsz-144 figures", sample: "€15,400" },
  { token: "title", spec: "64 / 64 · Fraunces 500", className: "font-serif text-title opsz-144", sample: "Untie supply-chain debt." },
  { token: "h1", spec: "44 / 48 · Fraunces 500", className: "font-serif text-h1 opsz-96", sample: "Audit this round" },
  { token: "h2", spec: "30 / 36 · Fraunces 500", className: "font-serif text-h2 opsz-72", sample: "Section heading" },
  { token: "h3", spec: "18 / 24 · Plex Sans 600", className: "font-sans text-h3", sample: "Card heading" },
  { token: "lead", spec: "18 / 28 · Plex Sans 400", className: "font-sans text-lead", sample: "Companies along a supply chain owe each other money in loops." },
  { token: "body", spec: "16 / 24 · Plex Sans 400", className: "font-sans text-body", sample: "Settlement is atomic: all invoices close, or none." },
  { token: "small", spec: "14 / 20 · Plex Sans 400", className: "font-sans text-small", sample: "Helper text sits one step below body." },
  { token: "label", spec: "13 / 18 · Plex Sans 500, sentence case", className: "font-sans text-label", sample: "Column label" },
  { token: "colhead", spec: "11 / 16 · Plex Sans 600, caps, 0.06em", className: "font-sans text-colhead uppercase", sample: "Column label" },
  { token: "mono", spec: "15 / 22 · Plex Mono 400", className: "font-mono text-mono tabular-nums", sample: "€3,100.50  −€8,500" },
  { token: "mono-small", spec: "13 / 18 · Plex Mono 400", className: "font-mono text-mono-small", sample: "7xKX…9fQa" },
];

function Section({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section id={id} className="border-t border-rule pt-8">
      <h2 className="font-serif text-h2">{title}</h2>
      {note && <p className="mt-1 max-w-2xl text-small text-ink-muted">{note}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function Sub({ children }: { children: ReactNode }) {
  return <h3 className="mb-3 text-label text-ink-muted">{children}</h3>;
}

export function Styleguide() {
  const t = useT();
  const [chainTime, setChainTime] = useState<number | null>(null);
  const [untieKey, setUntieKey] = useState(0);
  const [stampKey, setStampKey] = useState(0);
  const [loading, setLoading] = useState<ButtonProps["loading"]>(null);
  const [railStep, setRailStep] = useState<number | null>(2);
  const [rpcKey, setRpcKey] = useState(0);
  const [slipKey, setSlipKey] = useState(0);

  useEffect(() => setChainTime(Math.floor(Date.now() / 1000)), []);

  const rows: LedgerRow[] = SAMPLE_LEDGER.map((r, i) => ({ ...r, stampIndex: r.settled ? i : undefined }));

  return (
    <>
      <Masthead clusterName="Demo cluster" clusterAddress="7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAs9fQa" chainTime={chainTime} untieKey={untieKey} />

      <div className="bg-paper-sunk">
        <p className="mx-auto max-w-page px-6 py-2 text-small">
          <span className="font-mono text-mono-small font-semibold">{t("styleguide — sample data")}</span>
          <span className="text-ink-muted">{" "}{t("· Development only. Every figure on this page is made up for the styleguide and is not read from chain.")}</span>
        </p>
      </div>

      <main className="mx-auto flex max-w-page flex-col gap-12 px-6 pb-24 pt-12">
        <header>
          <h1 className="font-serif text-h1">{t("Styleguide — sample data")}</h1>
          <p className="mt-2 max-w-2xl text-body text-ink-muted">
            {t("The Ledger, as specified in docs/DESIGN.md. Rope graph and liquidity slider are not part of this page yet.")}
          </p>
        </header>

        <Section id="color" title={t("Colour")} note={t("One accent. Red appears only when the program rejects something.")}>
          <ul className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4 lg:grid-cols-6">
            {COLORS.map((c) => (
              <li key={c.name}>
                <span className={`block h-12 rounded-card border border-rule-strong ${c.swatch}`} />
                <p className="mt-2 font-mono text-mono-small">{c.name}</p>
                <p className="text-small text-ink-muted">{t(c.use)}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section id="type" title={t("Type")} note={t("Fraunces for headings and large figures, IBM Plex Sans for text, IBM Plex Mono for amounts, addresses and error names.")}>
          <dl className="flex flex-col">
            {TYPE_ROWS.map((row) => (
              <div key={row.token} className="grid grid-cols-[10rem_1fr] items-baseline gap-6 border-t border-rule py-3">
                <dt>
                  <span className="font-mono text-mono-small">{row.token}</span>
                  <span className="block text-small text-ink-muted">{row.spec}</span>
                </dt>
                <dd className={row.className}>{isMessageKey(row.sample) ? t(row.sample) : row.sample}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-small text-ink-muted">
            {t("Amounts:")}{" "} <span className="font-mono text-mono">{formatUnits(37_900_000_000n)}</span>{" "}
            <span className="font-mono text-mono">{formatUnits(3_100_500_000n)}</span>{" "}
            <span className="font-mono text-mono">{formatUnits(-8_500_000_000n)}</span>{" "}
            <span className="font-mono text-mono text-ink-faint">{formatUnits(null)}</span>{" "}{t("(unreadable data prints “")}{EM_DASH}{t("”, never 0).")}
          </p>
        </Section>

        <Section id="logo" title={t("Logo")} note={t("The knot opens into a straight line when the page loads and after every successful settlement.")}>
          <div className="flex flex-wrap items-center gap-8">
            <Logo untieKey={untieKey} />
            <Button variant="secondary" onClick={() => setUntieKey((n) => n + 1)}>
              {t("Replay")}
            </Button>
            <div className="flex items-center gap-3">
              <Monogram name="Kantelberg Machinebouw NV" />
              <Monogram name="Kantelberg Machinebouw NV" size={56} />
            </div>
          </div>
        </Section>

        <Section id="depth" title={t("Depth")} note={t("Four planes: desk, sheet, slip, ink. Light comes from the top, and ink never casts a shadow.")}>
          <div className="grid grid-cols-1 gap-10 md:grid-cols-3">
            <Sheet pad="sm">
              <p className="text-body">{t("A sheet of ledger paper on the desk.")}</p>
              <p className="mt-2 font-mono text-mono-small text-ink-muted">shadow-sheet</p>
            </Sheet>
            <Sheet stack={2} pad="sm">
              <p className="text-body">{t("A sheet with two more sheets under it.")}</p>
              <p className="mt-2 font-mono text-mono-small text-ink-muted">stack=2</p>
            </Sheet>
            <Sheet pad="sm">
              <div className="rounded-card border border-rule bg-paper-raised p-4 shadow-slip">
                <p className="text-body">{t("A slip on the sheet.")}</p>
                <p className="mt-2 font-mono text-mono-small text-ink-muted">shadow-slip</p>
              </div>
            </Sheet>
          </div>
        </Section>

        <Section id="figures" title={t("Figures")} note={t("Fraunces with lining tabular numerals; the euro sign is small and raised. An unread figure prints a dash in the same box.")}>
          <div className="flex flex-wrap items-end gap-x-12 gap-y-4">
            <Figure units={199_000_000_000n} size="hero" />
            <Figure units={37_900_000_000n} size="figure" />
            <Figure units={15_400_000_000n} size="sm" />
            <Figure units={null} size="figure" />
          </div>
        </Section>

        <Section id="stamp" title={t("Stamp")} note={t("Presses in over 180 ms; several stamps land 90 ms apart.")}>
          <div key={stampKey} className="flex flex-wrap items-center gap-10">
            <Stamp kind="settled" index={0} />
            <Stamp kind="settled" index={1} />
            <Stamp kind="rejected" detail="BudgetDeficit" index={2} />
            <Stamp kind="failed" index={3} />
            <Stamp kind="verified" index={4} />
            <Stamp kind="verified" size="sm" index={5} />
            <Stamp kind="settled" size="sm" index={6} />
          </div>
          <div className="mt-6">
            <Button variant="secondary" onClick={() => setStampKey((n) => n + 1)}>
              {t("Press again")}
            </Button>
          </div>
        </Section>

        <Section id="buttons" title={t("Buttons")} note={t("One primary button per page. Loading keeps the width and shows a 1 px line filling beneath the text.")}>
          <div className="flex flex-wrap items-center gap-4">
            <Button variant="primary" loading={loading}>
              {t("Settle in one transaction")}
            </Button>
            <Button variant="secondary">{t("Open round")}</Button>
            <Button variant="danger">{t("Replay a settled round")}</Button>
            <Button variant="secondary" disabled>
              {t("Disabled")}
            </Button>
            <Button variant="secondary" size="sm">{t("Small button")}</Button>
          </div>
          <div className="mt-4 flex flex-wrap gap-3">
            <Button variant="secondary" onClick={() => setLoading(null)}>{t("Idle")}</Button>
            <Button variant="secondary" onClick={() => setLoading("signing")}>{t("Signing")}</Button>
            <Button variant="secondary" onClick={() => setLoading("confirming")}>{t("Confirming")}</Button>
          </div>
        </Section>

        <Section id="accounts" title={t("Account cards")} note={t("Net is green when positive, ink when negative.")}>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            {SAMPLE_ACCOUNTS.map((a) => (
              <AccountCard key={a.vat} {...a} />
            ))}
            <AccountCard name="Unreadable Account" vat={null} owes={null} owed={null} />
          </div>
        </Section>

        <Section id="slips" title={t("Invoice slips")} note={t("Created, Accepted, Eligible (live countdown), Vetoed, Settled, Partially settled.")}>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {SAMPLE_SLIPS.map((s, i) => (
              <InvoiceSlip
                key={`${s.status}-${slipKey}`}
                status={s.status as InvoiceStatus}
                invoiceNo={`SAMPLE-${String(i + 1).padStart(4, "0")}`}
                seller={SAMPLE_ACCOUNTS[i % 5]!.name}
                debtor={SAMPLE_ACCOUNTS[(i + 2) % 5]!.name}
                amount={s.amount}
                remaining={"remaining" in s ? s.remaining : null}
                dueDate="2026-11-12"
                daysOverdue={15}
                ublHash={SAMPLE_HASH}
                eligibleInSeconds={s.eligibleInSeconds}
              />
            ))}
            <InvoiceSlip status="accepted" invoiceNo={null} seller={null} debtor={null} amount={null} dueDate={null} daysOverdue={null} ublHash={null} />
          </div>
          <div className="mt-6">
            <Button variant="secondary" onClick={() => setSlipKey((n) => n + 1)}>
              {t("Replay stamp and countdown")}
            </Button>
          </div>
        </Section>

        <Section id="ledger" title={t("Ledger")} note={t("32 px rows, margin line at the left, Explorer links open in a new tab. The last row shows an unreadable outstanding amount.")}>
          <LedgerTable rows={rows} />
        </Section>

        <Section id="rail" title={t("Round rail")} note={t("Choose the active step.")}>
          <div className="grid grid-cols-1 gap-8 md:grid-cols-[16rem_1fr]">
            <RoundRail
              current={railStep}
              steps={[
                { time: chainTime, txSig: SAMPLE_LEDGER[0].txSig },
                { time: chainTime === null ? null : chainTime + 40, txSig: SAMPLE_LEDGER[1].txSig },
                { time: null, txSig: null },
                { time: null, txSig: null },
                { time: null, txSig: null },
              ]}
            />
            <div className="flex flex-wrap content-start gap-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <Button key={i} variant="secondary" onClick={() => setRailStep(i)}>
                  {i === 5 ? t("All done") : t("Step {0}", i + 1)}
                </Button>
              ))}
              <Button variant="secondary" onClick={() => setRailStep(null)}>{t("Unknown")}</Button>
            </div>
          </div>
        </Section>

        <Section id="states" title={t("Empty, loading, error")}>
          <div className="grid grid-cols-1 gap-10 md:grid-cols-2">
            <div>
              <Sub>{t("Loading")}</Sub>
              <LoadingLedger rows={4} />
            </div>
            <div>
              <Sub>{t("Empty")}</Sub>
              <EmptyState action={<Button variant="secondary">{t("Upload a UBL file")}</Button>}>
                {t("No invoices yet. Upload a Peppol UBL file to start.")}
              </EmptyState>
            </div>
          </div>
          <div className="mt-8">
            <Sub>{t("RPC notice")}</Sub>
            <RpcNotice key={rpcKey} retryInSeconds={3} />
            <div className="mt-3">
              <Button variant="secondary" onClick={() => setRpcKey((n) => n + 1)}>{t("Restart countdown")}</Button>
            </div>
          </div>
        </Section>

        <Section id="ubl" title={t("Invoice upload")} note={t("Drop a Peppol BIS 3 UBL XML file; it is read in the browser and turns into a slip. Demo files: packages/ubl/fixtures/demo.")}>
          <UblIntake />
        </Section>
      </main>
    </>
  );
}
