"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

const SEALS = [[13, 15], [13, 46], [13, 77], [113, 28], [113, 64]] as const;
const ROPES = [
  ["M20 15 C63 14 85 79 56 66 C21 50 80 4 106 28", "M20 15 C44 15 57 25 72 28 C84 31 95 29 106 28"],
  ["M20 46 C52 62 115 53 75 40 C47 31 62 59 106 28", "M20 46 C37 46 47 42 59 37 C76 30 90 28 106 28"],
  ["M20 46 C49 14 96 12 79 52 C66 80 65 51 106 64", "M20 46 C38 47 48 53 66 60 C80 65 94 65 106 64"],
  ["M20 77 C36 42 97 20 101 50 C105 79 57 74 106 64", "M20 77 C39 80 49 79 66 74 C83 68 95 66 106 64"],
] as const;

const PLAYED_KEY = "unknot:welcome-knot-played";
let played = false;

/** An abstract knot opens once during the browser visit. The seals have no data behind them. */
export function WelcomeKnot() {
  const reduce = useReducedMotion();
  const [play, setPlay] = useState(false);
  useEffect(() => {
    if (played) return;
    played = true;
    try {
      if (sessionStorage.getItem(PLAYED_KEY)) return;
      sessionStorage.setItem(PLAYED_KEY, "1");
    } catch {
      // This document still plays the scene at most once.
    }
    setPlay(!reduce);
  }, [reduce]);
  const animate = play && !reduce;

  return (
    <svg
      aria-hidden="true"
      data-testid="welcome-knot"
      data-motion={animate ? "enabled" : "still"}
      viewBox="0 0 126 92"
      className="h-auto w-20 shrink-0 text-ink sm:w-28"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      {ROPES.map(([knot, loose]) => (
        <motion.path
          key={`${loose}:${animate}`}
          d={loose}
          data-resting-path={loose}
          initial={animate ? { d: knot } : false}
          animate={{ d: loose }}
          transition={{ duration: animate ? 1.2 : 0, ease: "easeInOut" }}
        />
      ))}
      {SEALS.map(([cx, cy]) => (
        <g key={`${cx}:${cy}`}>
          <circle cx={cx} cy={cy} r="7" className="fill-paper" />
          <circle cx={cx} cy={cy} r="4.5" strokeWidth="0.6" />
        </g>
      ))}
    </svg>
  );
}
