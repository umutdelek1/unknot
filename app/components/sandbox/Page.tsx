import type { ReactNode } from "react";
import { cx } from "@/lib/cx";

/** D: the page column. 24 px side padding from 768 px, 16 px below; sections are 32 px apart. */
export function Page({ children, className }: { children: ReactNode; className?: string }) {
  return <main id="main" tabIndex={-1} className={cx("mx-auto flex max-w-page flex-col gap-8 px-6 pt-8 pb-24 max-md:px-4", className)}>{children}</main>;
}
