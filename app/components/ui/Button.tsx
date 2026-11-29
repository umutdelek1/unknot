"use client";

import { useT } from "@/components/LanguageProvider";

import { motion, useReducedMotion } from "motion/react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "@/lib/cx";

// DESIGN §7.7.
// PLAN C.5. primary: green-ink ground with a soft ink-green shadow, 44 px high; 10 % darker on hover, pressed in (1 px down, inset) when
// active. One per page. secondary: raised paper, 1 px ink border. danger: raised paper, stamp-red border; text prefixed "ATTEMPT:" (attack panel only).
// loading:   "Signing…" / "Confirming…", width unchanged, no spinner; a 1 px line fills left to right beneath the text.

export type ButtonVariant = "primary" | "secondary" | "danger";
export type ButtonLoading = "signing" | "confirming" | null;

export interface ButtonProps extends Omit<ComponentPropsWithRef<"button">, "children"> {
  variant?: ButtonVariant;
  /** `sm` (32 px) is for buttons inside table rows and notices. */
  size?: "md" | "sm";
  loading?: ButtonLoading;
  children: ReactNode;
}

const VARIANT: Record<ButtonVariant, string> = {
  primary:
    "bg-green-ink text-paper border border-green-ink shadow-primary hover:bg-[color-mix(in_oklab,var(--color-green-ink),var(--color-ink)_10%)] active:shadow-inset",
  secondary:
    "bg-paper-raised text-ink border border-ink/80 shadow-[0_1px_0_rgb(31_38_51/0.06)] hover:bg-paper active:shadow-inset",
  danger: "bg-paper-raised text-stamp-red border border-stamp-red/80 hover:bg-red-wash",
};

const DISABLED =
  "disabled:cursor-not-allowed disabled:border-rule-strong disabled:bg-paper-sunk disabled:text-ink-faint disabled:shadow-none disabled:hover:bg-paper-sunk";

const SIZE: Record<NonNullable<ButtonProps["size"]>, string> = {
  md: "h-11 px-5 text-button",
  sm: "h-8 px-3 text-small",
};

export function Button({ variant = "primary", size = "md", loading = null, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  const t = useT();
  const reduce = useReducedMotion();
  const busy = loading !== null;
  const loadingText = loading === "confirming" ? t("Confirming…") : t("Signing…");

  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(
        "relative inline-flex items-center justify-center rounded-input font-semibold whitespace-nowrap transition-[background-color,box-shadow,transform] duration-[120ms] active:translate-y-px motion-reduce:transition-none",
        SIZE[size],
        VARIANT[variant],
        // A busy button keeps its own colours; only a genuinely disabled one greys out.
        !busy && DISABLED,
        className,
      )}
    >
      {/* Both labels share one grid cell, so the button never changes width. */}
      <span className="inline-grid">
        <span className={cx("col-start-1 row-start-1 text-center", busy && "invisible")}>
          {variant === "danger" && <span className="mr-1.5">{t("ATTEMPT:")}</span>}
          {children}
        </span>
        <span aria-hidden={!busy} className={cx("col-start-1 row-start-1 text-center", !busy && "invisible")}>
          {loadingText}
        </span>
      </span>
      {busy && (
        <motion.span
          aria-hidden="true"
          className="absolute inset-x-3 bottom-1.5 h-px origin-left bg-current"
          initial={{ scaleX: reduce ? 1 : 0 }}
          animate={{ scaleX: 1 }}
          transition={reduce ? { duration: 0 } : { duration: 1.6, ease: "linear", repeat: Infinity }}
        />
      )}
    </button>
  );
}
