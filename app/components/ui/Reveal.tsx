"use client";

import { useEffect, useState, type ReactNode } from "react";

// A block that opens by growing its row (grid-template-rows 0fr → 1fr, 180 ms) instead of appearing in one frame.
// It mounts collapsed and opens on the next frame. With reduced motion the CSS has no transition: it opens at once.
export function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <div
      className={`grid transition-[grid-template-rows] duration-[180ms] ease-ink motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"} ${className ?? ""}`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
