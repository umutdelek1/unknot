"use client";

import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

/**
 * Counts toward `target` (euros) over `ms` with ease-out (DESIGN §9: big figure changes count over 600 ms).
 * `null` stays `null`; reduced motion jumps straight to the target.
 */
export function useCountUp(target: number | null, ms = 600, instant = false): number | null {
  const [shown, setShown] = useState<number | null>(target);
  const from = useRef(target ?? 0);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (target === null) {
      setShown(null);
      return;
    }
    const start = from.current;
    if (reduce || instant || start === target) {
      from.current = target;
      setShown(target);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      // A frame timestamp can precede t0 (it marks the frame start); clamp so the count never dips below its start.
      const p = Math.min(1, Math.max(0, (now - t0) / ms));
      const eased = 1 - (1 - p) ** 3;
      const value = start + (target - start) * eased;
      from.current = value;
      setShown(p === 1 ? target : value);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, reduce, instant]);

  return reduce || instant || target === null ? target : shown;
}
