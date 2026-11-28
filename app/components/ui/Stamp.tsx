"use client";

import { useT } from "@/components/LanguageProvider";
import type { MessageKey } from "@/lib/i18n";
import { motion, useReducedMotion } from "motion/react";
import { cx } from "@/lib/cx";
import { INK_WEAR_FILTER } from "./InkDefs";

// DESIGN §7.4. The interface's signature: a rubber stamp.
// Double border, Plex Mono 600 caps, worn edge (SVG filter), tilted, 85 % opacity.
// Press animation: 0 ms scale 1.4 / opacity 0 → 120 ms scale 0.96 / opacity 0.9 → 180 ms scale 1.

export type StampKind = "settled" | "rejected" | "verified" | "failed";

const LABEL: Record<StampKind, MessageKey> = {
  settled: "SETTLED",
  rejected: "REJECTED",
  verified: "VERIFIED",
  failed: "FAILED",
};

const TILT: Record<StampKind, number> = { settled: -8, rejected: -4, verified: -8, failed: -4 };
const INK: Record<StampKind, string> = {
  settled: "text-green-ink",
  verified: "text-green-ink",
  rejected: "text-stamp-red",
  failed: "text-stamp-red",
};

/** Delay between stamps that land together (DESIGN §7.4). */
export const STAMP_STAGGER_SECONDS = 0.09;
export const STAMP_PRESS_SECONDS = 0.18;

export interface StampProps {
  kind: StampKind;
  /** Error name shown after the label, e.g. "BudgetDeficit" → `REJECTED · BudgetDeficit`. */
  detail?: string;
  /** `sm` is the inline seal used in ledger rows. */
  size?: "md" | "sm";
  /** Position in a group of stamps that land together; each waits `index × 90 ms`. */
  index?: number;
  /** Play the press animation on mount. Static stamps (e.g. ledger history) pass `false`. */
  animated?: boolean;
  className?: string;
}

export function Stamp({ kind, detail, size = "md", index = 0, animated = true, className }: StampProps) {
  const t = useT();
  const reduce = useReducedMotion();
  const tilt = TILT[kind];
  const word = t(LABEL[kind]);
  const label = detail ? `${word} · ${detail}` : word;
  const spokenLabel = t(SPOKEN[kind]);
  const spoken = detail ? `${spokenLabel}: ${detail}` : spokenLabel;
  const round = kind === "verified";
  const play = animated && !reduce;

  const frame = round ? (
    <span
      className={cx(
        "flex items-center justify-center rounded-seal border-2 border-current",
        size === "md" ? "size-28 p-1" : "size-20 p-0.5",
      )}
    >
      <span className="flex size-full items-center justify-center rounded-seal border border-current text-center font-mono text-label font-semibold tracking-[0.08em]">
        {label}
      </span>
    </span>
  ) : (
    <span className={cx("block rounded-input border-2 border-current", size === "md" ? "p-[3px]" : "p-px")}>
      <span
        className={cx(
          "block rounded-input border border-current font-mono font-semibold whitespace-nowrap tracking-[0.12em]",
          size === "md" ? "px-3 py-1 text-small" : "px-1.5 text-label",
        )}
      >
        {label}
      </span>
    </span>
  );

  return (
    <motion.span
      role="img"
      aria-label={spoken}
      data-stamp={kind}
      className={cx("stamp inline-block select-none", INK[kind], className)}
      style={{ filter: INK_WEAR_FILTER, rotate: tilt }}
      initial={play ? { scale: 1.4, opacity: 0 } : false}
      animate={
        play
          ? { scale: [1.4, 0.96, 1], opacity: [0, 0.9, 0.85] }
          : { scale: 1, opacity: 0.85 }
      }
      transition={play ? {
        duration: STAMP_PRESS_SECONDS,
        times: [0, 0.12 / STAMP_PRESS_SECONDS, 1],
        ease: "easeOut",
        delay: index * STAMP_STAGGER_SECONDS,
      } : { duration: 0 }}
    >
      <span aria-hidden="true">{frame}</span>
    </motion.span>
  );
}

const SPOKEN = { settled: "Settled", rejected: "Rejected", verified: "Verified", failed: "Failed" } as const;
