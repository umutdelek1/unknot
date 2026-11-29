"use client";

import { LOCKUP_HEIGHT, LOCKUP_VIEWBOX, LOCKUP_WIDTH, ROPE_BODY, ROPE_KNOT, ROPE_LINE, ROPE_STROKE, WORDMARK_X } from "./logo-geometry";

// DESIGN §6 and docs/brand/LOGO.md. The mark is one rope that writes "un" and is then pulled into a straight line; the
// line sits on the wordmark's baseline. On first mount and after every settlement the loop left in the rope unties:
// the knotted stretch is erased from the n's foot outwards while the straight line is drawn over it. With reduced
// motion (and in the prerendered HTML) only the straight line is shown.

export interface LogoProps {
  /**
   * Replays the knot → line animation whenever the value changes (and on first mount).
   * Pass a counter that increments on every successful settlement. `undefined` = play once on mount.
   */
  untieKey?: number;
  /** Size of the wordmark in px (1 em); the whole lockup scales with it. */
  size?: number;
  className?: string;
}

export function Logo({ untieKey = 0, size = 24, className }: LogoProps) {
  const scale = size / 100;
  return (
    <span translate="no" className={`inline-flex items-center text-ink ${className ?? ""}`}>
      <svg
        key={untieKey}
        width={Math.round(LOCKUP_WIDTH * scale * 10) / 10}
        height={Math.round(LOCKUP_HEIGHT * scale * 10) / 10}
        viewBox={LOCKUP_VIEWBOX}
        role="img"
        aria-label="Unknot"
        className="overflow-visible"
      >
        <g fill="none" stroke="currentColor" strokeWidth={ROPE_STROKE} strokeLinecap="round" strokeLinejoin="round">
          <path d={ROPE_BODY} />
          <path className="logo-line" d={ROPE_LINE} pathLength={1} strokeDasharray={1} />
          <path className="logo-knot" d={ROPE_KNOT} pathLength={1} strokeDasharray={1} />
        </g>
        <text
          x={WORDMARK_X}
          y={0}
          fill="currentColor"
          fontSize={100}
          className="font-serif"
          style={{ fontStyle: "italic", fontWeight: 600, fontVariationSettings: '"opsz" 36, "SOFT" 0', letterSpacing: -0.5 }}
        >
          unknot
        </text>
      </svg>
    </span>
  );
}
