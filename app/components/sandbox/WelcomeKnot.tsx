"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { reserveWelcomeKnot } from "@/lib/sandbox/storage";

// PLAN D.1, the hero image: five seals tied together by ten tangled ropes (viewBox 560 × 400; the seals sit on the pentagon
// of the rope graph). Once per tab the knot unties (hold 200 ms, ropes morph over 1 s with a 30 ms stagger, seals slide
// over 900 ms; about 1.5 s in all) into ten ledger lines. Every line ends in a small seal at both ends and hangs a
// little, so the resting image reads as ropes between accounts and not as a menu icon. Reduced motion, or a tab that has
// already played it, shows the resting state at once (`data-motion="still"`). Nothing here is a figure: no data behind it.

const VIEW = { w: 560, h: 400 } as const;
/** Company seals on the knot: the rope graph's pentagon, scaled by 0.78 around the centre. */
const SEALS = [[280, 42], [477, 168], [402, 317], [158, 317], [83, 168]] as const;
const SEAL_R = 22;
const END_R = 5.5;
const LINE_X = { from: 44, to: 516 } as const;
const LINE_Y0 = 38;
const LINE_STEP = 36;
const WIDTHS = [3, 2.5, 2.5, 2, 2, 2, 1.75, 1.75, 1.5, 1.5] as const;

/** Knot paths: each crosses the others near the centre (start seal → end seal). */
const KNOT = [
  "M280 42 C380 260 150 250 477 168",
  "M280 42 C120 210 470 120 402 317",
  "M83 168 C330 330 400 40 280 42",
  "M477 168 C240 120 300 420 402 317",
  "M477 168 C300 300 260 90 158 317",
  "M158 317 C360 300 40 60 83 168",
  "M402 317 C280 150 260 420 158 317",
  "M83 168 C250 120 60 380 158 317",
  "M280 42 C450 300 120 120 158 317",
  "M402 317 C150 330 420 200 280 42",
] as const;

const lineY = (k: number) => LINE_Y0 + LINE_STEP * k;
/** The untied line: a cubic with the same command structure as the knot (so it can morph), hanging 6 to 8 px. */
/** Ends and sag differ a little from line to line, so the lines read as ropes and not as a list. */
const endX = (k: number) => LINE_X.to - ((k * 7) % 4) * 12;
const LINES = KNOT.map((_, k) => {
  const y = lineY(k);
  const sag = 8 + ((k * 5) % 4) * 3;
  const x = endX(k);
  return `M${LINE_X.from} ${y} C${150 + (k % 3) * 20} ${y + sag} ${x - 110} ${y + sag + 2} ${x} ${y}`;
});

export function WelcomeKnot() {
  const reduce = useReducedMotion();
  const [play, setPlay] = useState(false);
  useEffect(() => {
    if (reserveWelcomeKnot()) setPlay(!reduce);
  }, [reduce]);
  const animate = play && !reduce;

  return (
    <svg
      aria-hidden="true"
      data-testid="welcome-knot"
      data-motion={animate ? "enabled" : "still"}
      viewBox={`0 0 ${VIEW.w} ${VIEW.h}`}
      className="block h-auto max-h-[22.5rem] w-full text-ink lg:max-h-none"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      {KNOT.map((knot, k) => (
        <motion.path
          key={`${k}:${animate}`}
          d={LINES[k]}
          data-resting-path={LINES[k]}
          strokeWidth={WIDTHS[k]}
          initial={animate ? { d: knot } : false}
          animate={{ d: LINES[k] }}
          transition={{ duration: animate ? 1 : 0, delay: animate ? 0.2 + k * 0.03 : 0, ease: [0.65, 0, 0.35, 1] }}
        />
      ))}
      {/* The small seals at both ends of every line appear as the knot comes undone. */}
      {KNOT.flatMap((_, k) =>
        [LINE_X.from, endX(k)].map((x) => (
          <motion.circle
            key={`${k}:${x}:${animate}`}
            cx={x}
            cy={lineY(k)}
            r={END_R}
            strokeWidth="1"
            className="fill-paper"
            initial={animate ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: animate ? 0.4 : 0, delay: animate ? 1 : 0 }}
          />
        )),
      )}
      {SEALS.map(([cx, cy], i) => (
        <motion.g
          key={`${i}:${animate}`}
          initial={animate ? { x: cx, y: cy } : false}
          animate={{ x: LINE_X.from, y: lineY(2 * i) }}
          transition={{ duration: animate ? 0.9 : 0, delay: animate ? 0.25 : 0, ease: [0.2, 0.7, 0.2, 1] }}
        >
          <circle r={SEAL_R} strokeWidth="1.25" className="fill-paper" />
          <circle r="16.5" strokeWidth="0.6" />
        </motion.g>
      ))}
    </svg>
  );
}
