import { Stamp } from "@/components/ui";
import type { UiError } from "@/lib/sandbox/tx";

// Program rejections get the REJECTED stamp and the SPEC error name (DESIGN §7.10, §10); anything else is a plain
// strip on `paper-sunk`: red is reserved for the chain refusing something.

export function Notice({ error }: { error: UiError | null }) {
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
  return (
    <p role="alert" className="bg-paper-sunk px-4 py-3 font-mono text-mono-small text-ink">
      {error.text}
    </p>
  );
}
