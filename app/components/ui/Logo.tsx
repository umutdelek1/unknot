"use client";

import { motion, useReducedMotion } from "motion/react";

// DESIGN §6. A 20 px overhand-knot mark drawn as one stroke, and the straight line it opens into.
const KNOT_PATH =
  "M26.7 15.6 C21.7 15.1,19.9 12.1,19.2 8.1 L18.8 7.1 L18.3 6.2 L17.7 5.3 L16.9 4.5 L16.1 3.7 L15.1 3.0 L14.1 2.5 L13.1 2.0 L12.1 1.7 L11.0 1.5 L10.0 1.4 L9.1 1.5 L8.2 1.6 L7.4 1.9 L6.8 2.3 L6.3 2.8 L5.9 3.4 L5.7 4.0 L5.7 4.6 L5.8 5.3 L6.2 6.0 L6.7 6.6 L7.3 7.3 L8.1 7.9 L9.0 8.4 L10.1 8.8 L11.2 9.2 L12.4 9.5 L13.7 9.6 L15.0 9.7 L16.3 9.6 L17.6 9.5 L18.8 9.2 L19.9 8.8 L21.0 8.4 L21.9 7.9 L22.7 7.3 L23.3 6.6 L23.8 6.0 L24.1 5.3 L24.3 4.6 L24.3 4.0 L24.1 3.4 L23.7 2.8 L23.2 2.3 L22.6 1.9 L21.8 1.6 L20.9 1.5 L20.0 1.4 L19.0 1.5 L17.9 1.7 L16.9 2.0 L15.9 2.5 L14.9 3.0 L13.9 3.7 L13.1 4.5 L12.3 5.3 L11.7 6.2 L11.2 7.1 L10.8 8.1 C10.1 12.1,8.3 15.1,3.3 15.6";
const LINE_PATH = "M3.3 15.6 H26.7";

const UNTIE_SECONDS = 0.6;

export interface LogoProps {
  /**
   * Replays the knot → line animation whenever the value changes (and on first mount).
   * Pass a counter that increments on every successful settlement. `undefined` = play once on mount.
   */
  untieKey?: number;
  className?: string;
}

export function Logo({ untieKey = 0, className }: LogoProps) {
  const reduce = useReducedMotion();

  return (
    <span className={`inline-flex items-center gap-2 text-ink ${className ?? ""}`}>
      <svg
        key={untieKey}
        width="30"
        height="20"
        viewBox="0 0 30 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {/* The straight line is the resting state; the knot is drawn first and erased (stroke-dashoffset) as the line is drawn. */}
        <motion.path
          d={LINE_PATH}
          initial={reduce ? false : { pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: UNTIE_SECONDS, ease: "easeInOut" }}
        />
        {!reduce && (
          <motion.path
            d={KNOT_PATH}
            initial={{ pathLength: 1, opacity: 1 }}
            animate={{ pathLength: 0, opacity: [1, 1, 0] }}
            transition={{ duration: UNTIE_SECONDS, ease: "easeInOut", times: [0, 0.95, 1] }}
          />
        )}
      </svg>
      <span className="font-serif text-h3 font-semibold italic">unknot</span>
    </span>
  );
}
