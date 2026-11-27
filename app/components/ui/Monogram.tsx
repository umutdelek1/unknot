import { initials } from "@/lib/format";
import { cx } from "@/lib/cx";

// DESIGN §7.2: company monogram, a seal. 40 px circle, 1 px ink border, Fraunces initials.
// The rope graph reuses it at 56 px.
export function Monogram({ name, size = 40, className }: { name: string; size?: 40 | 56; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-seal border border-ink bg-paper-raised font-serif font-medium text-ink",
        size === 40 ? "size-10 text-body" : "size-14 text-h3",
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
