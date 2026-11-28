import { TxLink } from "@/components/ui";
import { cx } from "@/lib/cx";
import type { SetupStep } from "@/lib/sandbox/setup";
import { useSandbox } from "./SandboxProvider";

const WORD: Record<Exclude<SetupStep["status"], "running">, string> = {
  pending: "Queued",
  done: "Done",
  failed: "Failed",
};

/** Every step of "Create new cluster", on ledger lines, each with its transaction once it has one. */
export function SetupProgress({ steps, open }: { steps: SetupStep[]; open: boolean }) {
  const network = useSandbox().config?.network ?? "devnet";
  const done = steps.filter((s) => s.status === "done").length;
  return (
    <details open={open} className="rounded-card border border-rule bg-paper-raised" data-testid="setup-progress">
      <summary className="cursor-pointer px-4 py-3 text-small font-medium">
        Setup · <span className="font-mono tabular-nums">{done}</span> of <span className="font-mono tabular-nums">{steps.length}</span> steps done
      </summary>
      <ol>
        {steps.map((step) => (
          <li key={step.id} data-step={step.id} data-status={step.status} className="flex min-h-8 items-center gap-4 border-t border-rule px-4 py-1 text-small">
            <span
              className={cx(
                "w-44 shrink-0 text-label font-semibold uppercase tracking-[0.08em]",
                step.status === "done" && "text-green-ink",
                step.status === "running" && "text-amber-ink",
                step.status === "pending" && "text-ink-faint",
                step.status === "failed" && "text-ink",
              )}
            >
              {step.status === "running" ? `Waiting for ${network}…` : WORD[step.status]}
            </span>
            <span className="min-w-0 flex-1 truncate">{step.label}</span>
            {step.error && <span className={cx("font-mono text-mono-small", step.programError ? "text-stamp-red" : "text-ink")}>{step.error}</span>}
            {step.signature && <TxLink sig={step.signature} />}
          </li>
        ))}
      </ol>
    </details>
  );
}
