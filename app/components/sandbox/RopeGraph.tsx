"use client";

import { useT } from "@/components/LanguageProvider";

// DESIGN §7.8 / PLAN E, the rope graph. Plain SVG in a fixed 720 × 440 geometry (drawn cropped to 640 × 440) (no measuring, no fitting, so it can never
// resize or blink): five seals on a fixed pentagon, one rope per invoice from its debtor to its seller.
//
// Thickness follows what is still outstanding, slack is the opposite, an invoice set off in full stays as a dashed
// trace. The two ropes of a two-way debt bow apart. Amount pills sit on their ropes, placed together so none touches
// another or a seal. Hover or focus (Tab) on a rope or a seal lifts its ropes and dims the rest; a readout line under the
// graph says it in words.
//
// When a round has settled, the closing cycles (cut from the RoundSettled event's (invoice, x) list by decomposeCycles)
// play one after another (PLAN E.5, tightened): the cycle's seals take focus and the rest fades (200 ms), green ink runs
// along its ropes in walk order (640 ms in all), each rope's amount flips to what is left and a green −€… rises from it,
// the ropes thin to the new amount (260 ms), 80 ms pass, the next cycle starts. Round 1 of the demo (two cycles) closes
// in 2.48 s; with the figure count and the stamps the settle takes about 3.1 s. Then the focus is released. With
// prefers-reduced-motion the end state is shown at once.

import { useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ClosingCycle } from "@unknot/client";
import { formatUnits, initials } from "@/lib/format";
import {
  CLOSE_GAP_MS as GAP_MS,
  CLOSE_INK_MS as INK_MS,
  CLOSE_THIN_MS as THIN_MS,
  DELTA_MS,
  FOCUS_MS,
  CROP,
  VIEW,
  labelSize,
  pentagonLayout,
  placeLabelsV2,
  planPlayback,
  ropeBows,
  ropeGeometryV2,
  ropeSlack,
  ropeWidth,
  sealBoxes,
  sealName,
  SEAL_RADIUS,
  type LabelRequest,
  type Point,
} from "@/lib/sandbox/rope";

export interface RopeNodeInput {
  id: string;
  name: string;
}

export interface RopeInvoice {
  id: string;
  debtor: string;
  seller: string;
  /** Outstanding before the round (the RoundSettled event's previous outstanding for the invoices it lists). */
  before: bigint;
  /** Outstanding now (after the round when it has settled). */
  after: bigint;
}

export interface RopeGraphProps {
  nodes: readonly RopeNodeInput[];
  invoices: readonly RopeInvoice[];
  /** Closing cycles of the settled round; null while there is nothing to play. */
  cycles: readonly ClosingCycle[] | null;
  /** Plays the closing once per key (the round address). null shows the current state. */
  playKey: string | null;
  /** Called when the animation of `playKey` has finished (at once when motion is reduced). */
  onPlayed?: (key: string) => void;
  /** `data-testid` of the figure (default "rope-graph"). */
  testId?: string;
  /** Replaces the figcaption sentence (the welcome preview says where its figures come from). */
  caption?: string;
  /** One frame of the welcome's untangling: seal positions and extra bow override the layout; amounts and names fade in with `reveal`. */
  intro?: RopeIntro | null;
  /** Ropes and seals take Tab focus (default). The welcome preview turns it off: 15 stops before its one action is too many. */
  focusable?: boolean;
}

/** A frame of the welcome intro (see WelcomeGraph): where the seals are, how far the ropes bow, how much of the text shows. */
export interface RopeIntro {
  centres: ReadonlyMap<string, Point>;
  /** Extra bow in px, alternating sides by rope index; 0 = the graph's own bows. */
  bowExtra: number;
  /** 0 → 1: opacity of the amount pills and the seal names. At 0 no pills are placed at all. */
  reveal: number;
}

interface InkState {
  index: number;
  count: number;
  key: string;
  /** The ropes have thinned: the green ink fades out. */
  fade: boolean;
}

/** The picture while a closing plays. */
interface Live {
  /** Amounts that decide width and slack. */
  shape: Map<string, bigint>;
  /** Amounts printed in the pills (they flip as the ink passes a rope, before the rope thins). */
  label: Map<string, bigint>;
  ink: Map<string, InkState>;
  thinning: Set<string>;
  /** Invoice ids of the cycle in view; everything else fades. `null` = no focus. */
  focus: Set<string> | null;
  /** −€… tags that rise from a pill (one per rope, removed after DELTA_MS). */
  deltas: Map<string, { amount: bigint; key: string }>;
}

type Active = { kind: "rope"; id: string } | { kind: "seal"; id: string } | null;

const MINUS = "−";
/** Opacity of ropes and seals that are not in the cycle in view (E.5) and of ropes not in the hovered selection (E.4). */
const FOCUS_DIM = 0.3;
const HOVER_DIM = 0.25;

export function RopeGraph({ nodes, invoices, cycles, playKey, onPlayed, testId = "rope-graph", caption, intro = null, focusable = true }: RopeGraphProps) {
  const t = useT();
  const reduce = useReducedMotion();
  const [played, setPlayed] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [active, setActive] = useState<Active>(null);
  const onPlayedRef = useRef(onPlayed);
  onPlayedRef.current = onPlayed;

  const playing = playKey !== null && played !== playKey && !reduce && cycles !== null && cycles.length > 0;
  const before = useMemo(() => new Map(invoices.map((i) => [i.id, i.before])), [invoices]);

  // Before the first paint of a new playback the ropes must already be at their "before" state.
  useLayoutEffect(() => {
    if (playing) setLive({ shape: new Map(before), label: new Map(before), ink: new Map(), thinning: new Set(), focus: null, deltas: new Map() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey, playing]);

  useEffect(() => {
    if (playKey === null || played === playKey) return;
    if (!playing) {
      setPlayed(playKey);
      setLive(null);
      onPlayedRef.current?.(playKey);
      return;
    }
    const frames = planPlayback(cycles!, before);
    let cancelled = false;
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(() => !cancelled && fn(), ms));
    const update = (fn: (s: Live) => Live) => setLive((s) => (s ? fn(s) : s));

    let t0 = 0;
    frames.forEach((frame, i) => {
      const key = `${playKey}:${i}`;
      const n = frame.ink.length;
      const ids = new Set(frame.ink.map((x) => x.invoice));
      const tInk = t0 + FOCUS_MS;
      const tThin = tInk + INK_MS;
      const tDone = tThin + THIN_MS;

      // 1. Focus on this cycle; ink and tags of the previous one are gone.
      at(t0, () => update((s) => ({ ...s, focus: ids, ink: new Map(), thinning: new Set(), deltas: new Map() })));
      // 2. Ink runs along the ropes in walk order, one continuous stroke around the loop.
      at(tInk, () =>
        update((s) => ({ ...s, ink: new Map(frame.ink.map((x) => [x.invoice, { index: x.index, count: x.count, key, fade: false }])) })),
      );
      // 3. As the ink passes a rope its pill shows what is left, and the amount closed rises from it.
      frame.ink.forEach((x, idx) => {
        const step = cycles![i]!.steps[idx]!;
        const when = tInk + ((idx + 1) * INK_MS) / n;
        const tag = `${key}:${idx}`;
        at(when, () =>
          update((s) => ({
            ...s,
            label: new Map(s.label).set(x.invoice, frame.remaining.get(x.invoice) ?? 0n),
            deltas: new Map(s.deltas).set(x.invoice, { amount: step.amount, key: tag }),
          })),
        );
        at(when + DELTA_MS, () =>
          update((s) => {
            if (s.deltas.get(x.invoice)?.key !== tag) return s;
            const deltas = new Map(s.deltas);
            deltas.delete(x.invoice);
            return { ...s, deltas };
          }),
        );
      });
      // 4. Thin: width and sag go to the new amount; a rope closed in full turns into a dashed trace.
      at(tThin, () =>
        update((s) => ({
          ...s,
          shape: frame.remaining,
          thinning: new Set([...frame.remaining].filter(([id, amount]) => amount === 0n && (s.shape.get(id) ?? 0n) > 0n).map(([id]) => id)),
        })),
      );
      at(tDone, () =>
        update((s) => ({ ...s, thinning: new Set(), ink: new Map([...s.ink].map(([id, ink]) => [id, { ...ink, fade: true }])) })),
      );
      t0 = tDone + GAP_MS;
    });
    // End: the focus is released (240 ms), then the closing is over.
    const tEnd = t0 - GAP_MS;
    at(tEnd, () => update((s) => ({ ...s, focus: null })));
    at(tEnd + FOCUS_MS, () => {
      setPlayed(playKey);
      setLive(null);
      onPlayedRef.current?.(playKey);
    });
    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
    // The plan depends on the chain data at the moment playback starts; later polls must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey, playing]);

  // The screens re-render every second (chain clock) and hand over new arrays; geometry is kept while the content is the same.
  const nodeKey = nodes.map((n) => `${n.id}\u0000${n.name}`).join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableNodes = useMemo(() => nodes, [nodeKey]);
  const invoiceKey = invoices.map((i) => `${i.id}:${i.debtor}:${i.seller}:${i.before}:${i.after}`).join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableInvoices = useMemo(() => invoices, [invoiceKey]);

  const restingCentres = useMemo(() => {
    const layout = pentagonLayout(stableNodes.length);
    return new Map(stableNodes.map((n, i) => [n.id, layout[i]!]));
  }, [stableNodes]);
  const centres = intro?.centres ?? restingCentres;
  const nameOf = useMemo(() => new Map(stableNodes.map((n) => [n.id, n.name])), [stableNodes]);
  const ownBows = useMemo(() => ropeBows(stableInvoices), [stableInvoices]);
  const extraBow = intro?.bowExtra ?? 0;
  const bows = useMemo(
    () => (extraBow === 0 ? ownBows : new Map(stableInvoices.map((inv, i) => [inv.id, (ownBows.get(inv.id) ?? 0) + (i % 2 ? -extraBow : extraBow)]))),
    [ownBows, stableInvoices, extraBow],
  );
  const reveal = intro?.reveal ?? 1;
  const largest = useMemo(() => stableInvoices.reduce((m, i) => (i.before > m ? i.before : m), 0n), [stableInvoices]);

  const showLive = playing && live !== null;
  const shapeOf = (inv: RopeInvoice) => (showLive ? (live!.shape.get(inv.id) ?? inv.before) : inv.after);
  const labelOf = (inv: RopeInvoice) => (showLive ? (live!.label.get(inv.id) ?? inv.before) : inv.after);

  // Pills for the amounts on screen right now, placed together so they keep clear of each other and of the seals.
  const labels = useMemo(() => {
    if (reveal === 0) return new Map<string, Point>();
    const requests: LabelRequest[] = [];
    for (const inv of stableInvoices) {
      const from = centres.get(inv.debtor);
      const to = centres.get(inv.seller);
      const shape = showLive ? (live!.shape.get(inv.id) ?? inv.before) : inv.after;
      const shown = showLive ? (live!.label.get(inv.id) ?? inv.before) : inv.after;
      if (!from || !to || (shape === 0n && shown === 0n)) continue;
      const { w, h } = labelSize(formatUnits(shown));
      requests.push({
        id: inv.id,
        rope: ropeGeometryV2(from, to, ropeSlack(shape, largest), bows.get(inv.id) ?? 0),
        w,
        h,
        weight: Number(shown / 1_000n),
      });
    }
    const obstacles = stableNodes.flatMap((n) => sealBoxes(centres.get(n.id)!, n.name));
    return placeLabelsV2(requests, obstacles);
  }, [stableInvoices, stableNodes, centres, bows, largest, showLive, live, reveal === 0]);

  // What each company owes and is owed now (for the readout and the seals' labels).
  const totals = useMemo(() => {
    const out = new Map<string, { owes: bigint; owed: bigint }>();
    for (const n of stableNodes) out.set(n.id, { owes: 0n, owed: 0n });
    for (const inv of stableInvoices) {
      const d = out.get(inv.debtor);
      const s = out.get(inv.seller);
      if (d) d.owes += inv.after;
      if (s) s.owed += inv.after;
    }
    return out;
  }, [stableInvoices, stableNodes]);

  const open = stableInvoices.filter((i) => i.after > 0n).length;
  // "done" stays once a closing has played in this view, also after the parent has dropped the key.
  const state = playing ? "playing" : played !== null ? "done" : "idle";

  const focusSeals = useMemo(() => {
    if (!showLive || !live!.focus) return null;
    const ids = new Set<string>();
    for (const inv of stableInvoices) if (live!.focus.has(inv.id)) ids.add(inv.debtor).add(inv.seller);
    return ids;
  }, [showLive, live, stableInvoices]);

  const ropeOpacity = (inv: RopeInvoice) => {
    if (showLive && live!.focus) return live!.focus.has(inv.id) ? 1 : FOCUS_DIM;
    if (!active) return 1;
    if (active.kind === "rope") return active.id === inv.id ? 1 : HOVER_DIM;
    return inv.debtor === active.id || inv.seller === active.id ? 1 : HOVER_DIM;
  };
  const fade = reduce ? undefined : `opacity ${showLive ? FOCUS_MS : 120}ms var(--ease-ink)`;

  const ropeText = (inv: RopeInvoice) => t("{0} owes {1} {2}", nameOf.get(inv.debtor) ?? "—", nameOf.get(inv.seller) ?? "—", formatUnits(inv.after));
  const sealText = (id: string) => {
    const sum = totals.get(id);
    return t("{0}: owes {1}, owed {2}", nameOf.get(id) ?? "—", formatUnits(sum?.owes ?? null), formatUnits(sum?.owed ?? null));
  };
  const readout =
    active === null
      ? ""
      : active.kind === "rope"
        ? (() => {
            const inv = stableInvoices.find((i) => i.id === active.id);
            return inv ? ropeText(inv) : "";
          })()
        : sealText(active.id);

  const clear = () => setActive(null);

  return (
    <figure className="flex flex-col gap-2" data-testid={testId} data-state={state} data-cycles={cycles?.length ?? 0}>
      <div className="aspect-[640/440] w-full" role="group" aria-label={t("Debt graph: {0} companies, {1} invoices with something outstanding", nodes.length, open)}>
        <svg
          viewBox={`${CROP.x} 0 ${CROP.w} ${VIEW.h}`}
          width="100%"
          className="block h-auto w-full"
          style={{ pointerEvents: state === "playing" || (intro !== null && reveal < 1) ? "none" : undefined }}
        >
          <g data-layer="ropes">
            {stableInvoices.map((inv) => {
              const from = centres.get(inv.debtor);
              const to = centres.get(inv.seller);
              if (!from || !to) return null;
              const remaining = shapeOf(inv);
              const closed = remaining === 0n;
              const thinning = showLive && live!.thinning.has(inv.id);
              const trace = closed && !thinning;
              const rope = ropeGeometryV2(from, to, closed ? 1 : ropeSlack(remaining, largest), bows.get(inv.id) ?? 0);
              const width = closed ? 1.25 : ropeWidth(remaining, largest);
              const move = reduce || intro !== null ? undefined : `stroke-width ${THIN_MS}ms var(--ease-ink), d ${THIN_MS}ms var(--ease-ink), stroke 120ms var(--ease-ink), opacity 120ms`;
              const ink = showLive ? live!.ink.get(inv.id) : undefined;
              // While the green ink runs, the rope under it pales, so the ink reads as ink and not as a darker shade.
              const inking = ink !== undefined && !ink.fade;
              return (
                <g
                  key={inv.id}
                  data-testid="rope"
                  data-invoice={inv.id}
                  data-remaining={remaining.toString()}
                  data-closed={trace}
                  role="img"
                  tabIndex={focusable ? 0 : undefined}
                  aria-label={ropeText(inv)}
                  className="outline-offset-4"
                  style={{ opacity: ropeOpacity(inv), transition: fade }}
                  onPointerEnter={() => setActive({ kind: "rope", id: inv.id })}
                  onPointerLeave={clear}
                  onFocus={() => setActive({ kind: "rope", id: inv.id })}
                  onBlur={clear}
                >
                  {/* A wide invisible stroke makes a thin rope easy to point at. */}
                  <path d={rope.d} fill="none" stroke="transparent" strokeWidth={18} pointerEvents="stroke" />
                  <path
                    d={rope.d}
                    fill="none"
                    strokeLinecap="round"
                    style={{
                      stroke: inking ? "var(--color-rule)" : trace ? "var(--color-rule-strong)" : "var(--color-ink)",
                      strokeWidth: width,
                      strokeDasharray: trace ? "5 4" : undefined,
                      transition: move,
                    }}
                  />
                  {/* Twist: a lighter dashed core suggests rope from 3 px up. */}
                  {!closed && width >= 3 && (
                    <path
                      d={rope.d}
                      fill="none"
                      strokeLinecap="butt"
                      style={{
                        stroke: "var(--color-paper)",
                        strokeOpacity: 0.28,
                        strokeWidth: Math.max(0.75, 0.22 * width),
                        strokeDasharray: "7 6",
                        transition: move,
                      }}
                    />
                  )}
                  {ink && (
                    <path
                      key={ink.key}
                      className="rope-ink"
                      data-fade={ink.fade}
                      d={rope.d}
                      pathLength={1}
                      fill="none"
                      strokeLinecap="round"
                      style={
                        {
                          stroke: "var(--color-green-ink)",
                          strokeWidth: Math.max(width + 1.5, 4),
                          "--rope-ink-ms": `${INK_MS / ink.count}ms`,
                          "--rope-ink-delay": `${(INK_MS / ink.count) * ink.index}ms`,
                          transition: move,
                        } as React.CSSProperties
                      }
                    />
                  )}
                  {!closed && <circle cx={rope.tip.x} cy={rope.tip.y} r={3.5} style={{ fill: "var(--color-ink)" }} />}
                </g>
              );
            })}
          </g>

          <g data-layer="seals">
            {stableNodes.map((n) => {
              const c = centres.get(n.id)!;
              const inFocus = focusSeals?.has(n.id) ?? false;
              const name = sealName(c, n.name);
              const dim = focusSeals && !inFocus ? FOCUS_DIM : 1;
              return (
                <g
                  key={n.id}
                  data-testid="rope-seal"
                  data-company={n.id}
                  role="img"
                  tabIndex={focusable ? 0 : undefined}
                  aria-label={sealText(n.id)}
                  className="outline-offset-4"
                  style={{ opacity: dim, transition: fade }}
                  onPointerEnter={() => setActive({ kind: "seal", id: n.id })}
                  onPointerLeave={clear}
                  onFocus={() => setActive({ kind: "seal", id: n.id })}
                  onBlur={clear}
                >
                  <ellipse cx={c.x} cy={c.y + 30} rx={24} ry={5} className="fill-ink/10" />
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={SEAL_RADIUS}
                    className="fill-paper-raised stroke-ink"
                    style={{ strokeWidth: inFocus ? 2 : 1.25, transition: reduce ? undefined : "stroke-width 240ms var(--ease-ink)" }}
                  />
                  <circle cx={c.x} cy={c.y} r={SEAL_RADIUS - 5} className="fill-none stroke-ink" strokeWidth={0.5} />
                  <text x={c.x} y={c.y + 6} textAnchor="middle" className="fill-ink font-serif" style={{ fontSize: 17, fontVariantCaps: "normal" }}>
                    {initials(n.name)}
                  </text>
                  <text
                    textAnchor="middle"
                    className="fill-ink stroke-paper font-sans"
                    style={{ fontSize: 12, fontWeight: 500, strokeWidth: 4, strokeLinejoin: "round", paintOrder: "stroke", opacity: reveal }}
                  >
                    {name.lines.map((line, i) => (
                      <tspan key={i} x={c.x} y={name.top + 11 + i * 14}>
                        {line}
                      </tspan>
                    ))}
                  </text>
                </g>
              );
            })}
          </g>

          <g data-layer="labels">
            {stableInvoices.map((inv) => {
              const at: Point | undefined = labels.get(inv.id);
              if (!at) return null;
              const text = formatUnits(labelOf(inv));
              const { w, h } = labelSize(text);
              const delta = showLive ? live!.deltas.get(inv.id) : undefined;
              const bold = active?.kind === "rope" && active.id === inv.id;
              return (
                <g key={inv.id} data-label={inv.id} pointerEvents="none" style={{ opacity: ropeOpacity(inv) * reveal, transition: intro ? undefined : fade }}>
                  {/* The pill rests on the paper: a 1 px shadow under it, then the pill. */}
                  <rect x={at.x - w / 2} y={at.y - h / 2 + 1} width={w} height={h} rx={3} className="fill-ink/10" />
                  <rect x={at.x - w / 2} y={at.y - h / 2} width={w} height={h} rx={3} className="fill-paper-raised stroke-rule-strong" strokeWidth={0.75} />
                  <text
                    x={at.x}
                    y={at.y + 4}
                    textAnchor="middle"
                    className="fill-ink amount"
                    style={{ fontSize: 12, fontWeight: bold ? 600 : 400, fontVariantNumeric: "tabular-nums" }}
                  >
                    {text}
                  </text>
                  {delta && (
                    <text
                      key={delta.key}
                      x={at.x}
                      y={at.y - h / 2 - 4}
                      textAnchor="middle"
                      className="rope-delta fill-green-ink amount"
                      style={{ fontSize: 12, fontWeight: 600, fontVariantNumeric: "tabular-nums", ["--rope-delta-ms" as string]: `${DELTA_MS}ms` }}
                    >
                      {MINUS}
                      {formatUnits(delta.amount)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      {/* One reserved line: what the pointed-at rope or seal says, in words. */}
      <p className="h-5 truncate text-small text-ink-muted" aria-live="polite" data-testid="rope-readout">
        {readout || " "}
      </p>
      <figcaption className="text-small text-ink-muted">
        {caption ?? t("A rope is an invoice from its debtor to its seller; it thins as it is set off. A dashed line is an invoice set off in full.")}
      </figcaption>
    </figure>
  );
}

