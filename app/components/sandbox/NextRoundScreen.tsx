"use client";

import { useT } from "@/components/LanguageProvider";

// Round 2 and later: the budgets of the next round (SPEC "Demo akışı" step 4, plan 6b "Tur 2 bütçesi").
// Every member brings cash into the vault; the default is DEFAULT_BUDGET_PERCENT of what it still owes, the same
// function the server uses. "Fund wallets and open round" asks the tEURC faucet for the amounts (sandbox token,
// minted by the server into the members' ops-key accounts), opens the round, and the round screen deposits them.

import { DEFAULT_BUDGET_PERCENT, SANDBOX_ROLES, defaultBudgets } from "@unknot/client";
import type { Address } from "@solana/kit";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { Button, EmptyState, LoadingLedger, Sheet } from "@/components/ui";
import { EM_DASH, formatUnits } from "@/lib/format";
import { budgetCap, parseEuroInput, toEuroInput } from "@/lib/sandbox/budget-input";
import { eligibleInvoices, memberName, memberTotals, sortMembers } from "@/lib/sandbox/derive";
import { fundBudgets, openRound } from "@/lib/sandbox/round";
import { toUiError, type UiError } from "@/lib/sandbox/tx";
import { Notice } from "./Notice";
import { Page } from "./Page";
import { PendingNote } from "./PendingNote";
import { useSandbox } from "./SandboxProvider";
import { roundNumber, track } from "@/lib/analytics";

export function NextRoundScreen() {
  const t = useT();
  const sb = useSandbox();
  const router = useRouter();
  const view = sb.view;
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"fund" | "open" | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const inFlight = useRef(false);

  const members = useMemo(
    () => (view ? sortMembers(view.members, sb.signers ? SANDBOX_ROLES.map((k) => sb.signers![k].ops.address as string) : []) : []),
    [view, sb.signers],
  );
  const totals = useMemo(() => (view ? memberTotals(members, view.invoices) : null), [view, members]);
  const defaults = useMemo(
    () => (view ? defaultBudgets(members.map((m) => m.address), view.invoices) : new Map<string, bigint>()),
    [view, members],
  );

  if (!sb.ready) return <Page><LoadingLedger rows={4} /></Page>;
  if (!sb.cluster || sb.missing) {
    return (
      <Page>
        <EmptyState action={<Button variant="secondary" onClick={() => router.push("/")}>{t("Go to the cluster")}</Button>}>{t("No cluster is open in this browser.")}</EmptyState>
      </Page>
    );
  }
  if (!view) return <Page><LoadingLedger rows={5} /></Page>;

  const c = view.cluster.data;
  const nextId = c.roundCounter + 1n;
  const eligible = eligibleInvoices(view.invoices, c.eligibilityDelayS, sb.now);

  if (c.activeRound !== 0n) {
    return (
      <Page>
        <EmptyState action={<Button variant="secondary" onClick={() => router.push("/round")}>{t("Go to round")}{" "}{c.activeRound.toString()}</Button>}>
          {t("Round")}{" "} {c.activeRound.toString()}{" "}{t("is open. Budgets are funded before a round opens.")}
        </EmptyState>
      </Page>
    );
  }

  const rows = members.map((m) => {
    const owes = totals?.get(m.address)?.owes ?? 0n;
    const cap = budgetCap(owes);
    const text = typed[m.address] ?? toEuroInput(defaults.get(m.address) ?? 0n);
    const units = parseEuroInput(text);
    const problem = units === null ? t("Enter euros, up to two decimals.") : units > cap ? t("At most {0}.", formatUnits(cap)) : null;
    return { m, owes, cap, text, units, problem };
  });
  const valid = rows.every((r) => r.problem === null);
  const total = rows.reduce((s, r) => s + (r.units ?? 0n), 0n);

  async function go() {
    if (inFlight.current || !valid) return;
    if (!sb.cluster || !sb.token) {
      setError({ text: "This browser has no token for this cluster. Create a new cluster.", program: false });
      return;
    }
    const finish = sb.beginAction();
    if (!finish) return;
    inFlight.current = true;
    setError(null);
    try {
      setBusy("fund");
      await fundBudgets(sb.token, sb.cluster, new Map(rows.map((r) => [r.m.address as Address, r.units ?? 0n])));
      setBusy("open");
      await openRound(sb.token, sb.cluster, sb.now);
      track("round_opened", { round_number: roundNumber(nextId), with_budget: total > 0n });
      await sb.refresh();
      router.push("/round");
    } catch (e) {
      track("action_failed", { action: "round_open" });
      setError(toUiError(e));
    } finally {
      finish();
      inFlight.current = false;
      setBusy(null);
    }
  }

  return (
    <Page>
      <header className="flex items-start justify-between gap-8">
        <div>
          <h1 className="font-serif text-h1">
            {t("Round")}{" "} <span className="font-mono tabular-nums text-h2" data-testid="next-round-id">{nextId.toString()}</span>{" "}{t("· Budgets")}
          </h1>
          <p className="mt-1 max-w-[46rem] text-body text-ink-muted">
            {t("Each company may bring cash into the vault. The default is")}{" "} {DEFAULT_BUDGET_PERCENT}{t("% of what it still owes. The sandbox token (tEURC) is issued to each company's operations account when you fund the wallets; the round then deposits it.")}
          </p>
        </div>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => setTyped({})} disabled={busy !== null}>{t("Reset to")}{" "}{DEFAULT_BUDGET_PERCENT}%</Button>
          <Button onClick={go} loading={busy === null ? null : "confirming"} disabled={!valid || eligible.length === 0}>
            {t("Fund wallets and open round")}
          </Button>
        </div>
      </header>

      <Notice error={error} onRetry={() => void go()} />
      <PendingNote active={busy !== null} what={busy === "fund" ? t("Issuing the sandbox token to the operations accounts.") : t("Opening the round.")} />
      {eligible.length === 0 && (
        <p className="text-small text-amber-ink">{t("No accepted invoice is eligible yet; the round opens once one is.")}</p>
      )}

      <Sheet aria-labelledby="next-budgets-h" pad="md" className="flex flex-col gap-3">
        <h2 id="next-budgets-h" className="font-serif text-h2">{t("Budgets for round")}{" "}{nextId.toString()}</h2>
        <div className="relative overflow-x-auto overscroll-x-contain rounded-card border border-rule bg-paper-raised shadow-slip">
          <table className="w-full min-w-[40rem] border-collapse text-small" data-testid="next-budgets">
            <thead>
              <tr className="border-b border-ink text-left text-colhead uppercase text-ink-muted">
                <th scope="col" className="h-9 px-3">{t("Member")}</th>
                <th scope="col" className="h-9 px-3 text-right">{t("Still owes")}</th>
                <th scope="col" className="h-9 px-3 text-right">{t("Budget (EUR)")}</th>
                <th scope="col" className="h-9 px-3 text-right">{t("Largest budget")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ m, owes, cap, text, problem }) => (
                <tr key={m.address} className="border-b border-rule last:border-b-0" data-member={m.address}>
                  <th scope="row" className="h-10 px-3 text-left font-normal">{memberName(m.data)}</th>
                  <td className="h-10 px-3 text-right amount text-mono">{formatUnits(owes)}</td>
                  <td className="h-10 px-3 text-right">
                    <input
                      inputMode="decimal"
                      className="h-8 w-32 rounded-input border border-rule-strong bg-paper-sunk px-2 shadow-inset focus:border-ink focus:bg-paper-raised text-right font-mono text-mono tabular-nums"
                      value={text}
                      onChange={(e) => setTyped((t) => ({ ...t, [m.address]: e.target.value }))}
                      aria-label={t("Budget of {0} in euros", memberName(m.data))}
                      aria-invalid={problem !== null}
                      disabled={busy !== null}
                      data-testid="budget-input"
                    />
                    {problem && <span className="mt-1 block text-small text-ink-muted" role="status">{problem}</span>}
                  </td>
                  <td className="h-10 px-3 text-right amount text-mono text-ink-muted">{formatUnits(cap)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-ink">
                <th scope="row" className="h-10 px-3 text-left font-semibold">{t("Total")}</th>
                <td />
                <td className="h-10 px-3 text-right amount text-mono font-semibold" data-testid="next-total" data-units={valid ? total.toString() : ""}>
                  {valid ? formatUnits(total) : EM_DASH}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </Sheet>
    </Page>
  );
}
