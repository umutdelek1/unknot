"use client";

import { useT } from "@/components/LanguageProvider";

import { motion, useReducedMotion } from "motion/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "@/lib/cx";

// DESIGN §7.7.
// primary:   green-ink ground, paper text, 44 px high, 2 px corners; 6 % darker on hover, 1 px down when pressed. One per page.
// secondary: transparent, 1 px ink border.
// danger:    transparent, 1 px stamp-red; text prefixed "ATTEMPT:" (attack panel only).
// loading:   "Signing…" / "Confirming…", width unchanged, no spinner; a 1 px line fills left to right beneath the text.

export type ButtonVariant = "primary" | "secondary" | "danger";
export type ButtonLoading = "signing" | "confirming" | null;

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  variant?: ButtonVariant;
  loading?: ButtonLoading;
  children: ReactNode;
}

const VARIANT: Record<ButtonVariant, string> = {
  primary:
    "bg-green-ink text-paper border border-green-ink hover:bg-[color-mix(in_oklab,var(--color-green-ink),var(--color-ink)_6%)]",
  secondary: "bg-transparent text-ink border border-ink hover:bg-paper-sunk",
  danger: "bg-transparent text-stamp-red border border-stamp-red hover:bg-red-wash",
};

const DISABLED = "disabled:cursor-not-allowed disabled:border-rule-strong disabled:bg-paper-sunk disabled:text-ink-faint disabled:hover:bg-paper-sunk";

export function Button({ variant = "primary", loading = null, className, children, disabled, type = "button", ...rest }: ButtonProps) {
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
        "relative inline-flex h-11 items-center justify-center rounded-input px-5 text-button font-semibold whitespace-nowrap transition-none active:translate-y-px",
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
