"use client";

import { useEffect, useState } from "react";

/** Counts down from `seconds` (read from chain by the caller) once per second; stops at 0. `null` stays `null`. */
export function useCountdown(seconds: number | null | undefined): number | null {
  const [left, setLeft] = useState<number | null>(seconds ?? null);

  useEffect(() => {
    setLeft(seconds ?? null);
    if (seconds === null || seconds === undefined) return;
    const end = Date.now() + seconds * 1000;
    const id = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      setLeft(remaining);
      if (remaining === 0) window.clearInterval(id);
    }, 250);
    return () => window.clearInterval(id);
  }, [seconds]);

  return left;
}
