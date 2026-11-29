"use client";

import { useEffect, useMemo, useState } from "react";
import { useReducedMotion } from "motion/react";
import { useT } from "@/components/LanguageProvider";
import { pentagonLayout, type Point } from "@/lib/sandbox/rope";
import { reserveWelcomeKnot } from "@/lib/sandbox/storage";
import type { DemoData } from "@/lib/sandbox/demo";
import { RopeGraph, type RopeInvoice, type RopeIntro } from "./RopeGraph";

// The welcome's hero image: the real rope graph of the demo, drawn from the demo files (five companies and ten
// Peppol BIS 3 UBL compatible invoices) and labelled as a preview. Once per tab the ropes start as a knot (the seals
// sit crossed, close together, the ropes bowed hard) and settle into the pentagon the cluster screen shows (about
// 1.5 s: 150 ms hold, 1100 ms untangle, 250 ms for the amounts and names). Reduced motion, or a tab that has already
// played it, shows the settled graph at once (`data-motion="still"`). Every amount comes from the files.

const HOLD_MS = 150;
const MOVE_MS = 1100;
const REVEAL_MS = 250;
export const WELCOME_INTRO_MS = HOLD_MS + MOVE_MS + REVEAL_MS;
/** Start of the untangling: the seals crossed (each on the pentagon point two along) and drawn towards the centre. */
const TANGLE_SCALE = 0.5;
const TANGLE_BOW = 90;
const CENTRE = { x: 360, y: 218 } as const;

const vatKey = (vat: string) => vat.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** ease-flow, cubic-bezier(0.65, 0, 0.35, 1), close enough for a frame curve: a symmetric cubic ease. */
const easeFlow = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export function WelcomeGraph({ demo }: { demo: DemoData | null }) {
  const t = useT();
  const reduce = useReducedMotion();

  const { nodes, invoices } = useMemo(() => {
    if (!demo) return { nodes: [], invoices: [] as RopeInvoice[] };
    const byVat = new Map(demo.companies.map((c) => [vatKey(c.vat), c.id as string]));
    const invoices: RopeInvoice[] = [];
    for (const inv of demo.invoices) {
      const debtor = byVat.get(vatKey(inv.parsed.buyerVat));
      const seller = byVat.get(vatKey(inv.parsed.sellerVat));
      if (!debtor || !seller) continue;
      invoices.push({ id: inv.file, debtor, seller, before: inv.parsed.amount, after: inv.parsed.amount });
    }
    return { nodes: demo.companies.map((c) => ({ id: c.id as string, name: c.name })), invoices };
  }, [demo]);

  const ready = nodes.length > 0;
  const [play, setPlay] = useState(false);
  const [elapsed, setElapsed] = useState<number | null>(null);

  useEffect(() => {
    if (!ready) return;
    if (reserveWelcomeKnot() && !reduce) setPlay(true);
  }, [ready, reduce]);

  useEffect(() => {
    if (!play) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const ms = now - start;
      setElapsed(ms);
      if (ms < WELCOME_INTRO_MS) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [play]);

  const resting = useMemo(() => {
    const layout = pentagonLayout(nodes.length);
    return new Map(nodes.map((n, i) => [n.id, layout[i]!]));
  }, [nodes]);
  const tangled = useMemo(() => {
    const layout = pentagonLayout(nodes.length);
    return new Map(
      nodes.map((n, i): [string, Point] => {
        const p = layout[(i * 2) % nodes.length]!;
        return [n.id, { x: CENTRE.x + (p.x - CENTRE.x) * TANGLE_SCALE, y: CENTRE.y + (p.y - CENTRE.y) * TANGLE_SCALE }];
      }),
    );
  }, [nodes]);

  const animating = play && !reduce && (elapsed === null || elapsed < WELCOME_INTRO_MS);
  let intro: RopeIntro | null = null;
  if (animating) {
    const ms = elapsed ?? 0;
    const move = easeFlow(Math.min(1, Math.max(0, (ms - HOLD_MS) / MOVE_MS)));
    const reveal = Math.min(1, Math.max(0, (ms - HOLD_MS - MOVE_MS) / REVEAL_MS));
    intro = {
      centres:
        move >= 1
          ? resting
          : new Map(nodes.map((n) => {
              const a = tangled.get(n.id)!;
              const b = resting.get(n.id)!;
              return [n.id, { x: lerp(a.x, b.x, move), y: lerp(a.y, b.y, move) }];
            })),
      bowExtra: TANGLE_BOW * (1 - move),
      reveal,
    };
  }

  return (
    <div data-testid="welcome-knot" data-motion={play && !reduce ? "enabled" : "still"} data-settled={ready && !animating}>
      <RopeGraph
        testId="welcome-graph"
        nodes={nodes}
        invoices={invoices}
        cycles={null}
        playKey={null}
        intro={intro}
        focusable={false}
        caption={t("Preview from the demo files: a rope is an invoice from its debtor to its seller. Nothing is on-chain yet.")}
      />
    </div>
  );
}
