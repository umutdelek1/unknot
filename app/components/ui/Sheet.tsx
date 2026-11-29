import type { ComponentPropsWithoutRef, ElementType } from "react";
import { cx } from "@/lib/cx";

// PLAN C.1 / DIRECTION "four planes". A sheet of ledger paper lying on the desk: grain, a three-layer ink-tinted shadow,
// 6 px corners. `stack` shows one or two more sheets under it (3 px and 6 px offset edges) for a sheet that holds
// several pages (the hero ledger, the audit report). Ink on it never gets a shadow.

export type SheetPad = "none" | "sm" | "md" | "lg";

const PAD: Record<SheetPad, string> = {
  none: "",
  sm: "p-5",
  md: "p-8 max-md:p-5",
  lg: "p-12 max-[1360px]:p-10 max-md:p-5",
};

export type SheetProps<T extends ElementType = "section"> = {
  as?: T;
  stack?: 0 | 1 | 2;
  pad?: SheetPad;
  className?: string;
} & Omit<ComponentPropsWithoutRef<T>, "as" | "className">;

export function Sheet<T extends ElementType = "section">({ as, stack = 0, pad = "md", className, children, ...rest }: SheetProps<T>) {
  const Tag: ElementType = as ?? "section";
  return (
    <Tag className={cx("relative isolate rounded-sheet border border-rule/70 paper-grain shadow-sheet", PAD[pad], className)} {...rest}>
      {stack >= 1 && (
        <span
          aria-hidden="true"
          className="absolute inset-x-1.5 -bottom-[3px] -z-10 h-full rounded-sheet border border-rule/70 bg-paper-edge-1 shadow-slip"
        />
      )}
      {stack >= 2 && (
        <span aria-hidden="true" className="absolute inset-x-3 -bottom-[6px] -z-20 h-full rounded-sheet border border-rule/70 bg-paper-edge-2" />
      )}
      {children}
    </Tag>
  );
}
