import { Button, Stamp } from "@/components/ui";
import type { UiError } from "@/lib/sandbox/tx";

// Program rejections get the REJECTED stamp and the SPEC error name (DESIGN §7.10, §10); anything else is a plain
// strip on `paper-sunk`: red is reserved for the chain refusing something. A timeout, a busy server or a dropped
// connection says what happened, that nothing was lost, and offers "Try again" (secondary: the one green button is
// elsewhere on the screen).

export function Notice({ error, onRetry }: { error: UiError | null; onRetry?: () => void }) {
  if (!error) return null;
  if (error.program) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-x-6 gap-y-2 bg-red-wash px-4 py-3">
        <Stamp kind="rejected" detail={error.text} />
        <p className="text-small">
          Rejected by the program: <span className="font-mono text-stamp-red">{error.text}</span>. No balances changed.
        </p>
      </div>
    );
  }
  // Explained failures (kind set, not "other") are sentences; a raw message stays in mono.
  const prose = error.kind !== undefined && error.kind !== "other";
  return (
    <div role="alert" data-testid="notice" data-kind={error.kind ?? "other"} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 bg-paper-sunk px-4 py-3">
      <p className={prose ? "min-w-0 flex-1 text-small text-ink" : "min-w-0 flex-1 font-mono text-mono-small text-ink"}>{error.text}</p>
      {error.retryable && onRetry && (
        <Button variant="secondary" className="h-8! px-3!" onClick={onRetry} data-testid="notice-retry">
          Try again
        </Button>
      )}
    </div>
  );
}
