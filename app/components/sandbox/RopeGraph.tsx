"use client";

// DESIGN §7.8, the rope graph. React Flow with a custom node (the company seal) and a custom edge (a rope);
// no background, no grid dots, no minimap, no controls, nothing can be dragged.
//
// Every rope is an invoice from its debtor to its seller. Thickness follows what is still outstanding, slack is the
// opposite, an invoice set off in full stays as a dashed trace. When a round has settled, the closing cycles (cut from the
// RoundSettled event's (invoice, x) list by decomposeCycles) play one after another: green ink runs along the ropes
// of the cycle (500 ms), the ropes thin to what is left (300 ms), 150 ms pass, the next cycle starts. With
// prefers-reduced-motion the end state is shown at once.

import {
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { useReducedMotion } from "motion/react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ClosingCycle } from "@unknot/client";
import { Monogram } from "@/components/ui";
import { formatUnits } from "@/lib/format";
import {
  GAP_MS,
  INK_MS,
  THIN_MS,
  circleLayout,
  planPlayback,
  ropeGeometry,
  ropeSlack,
  ropeWidth,
  SEAL_RADIUS,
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
}

interface RopeEdgeData extends Record<string, unknown> {
  from: Point;
  to: Point;
  remaining: bigint;
  largest: bigint;
  /** Ink flow along this rope in the current cycle. */
  ink: { index: number; count: number; key: string } | null;
  animate: boolean;
}
type RopeEdgeType = Edge<RopeEdgeData, "rope">;
type SealData = { name: string };
type SealNodeType = Node<SealData, "seal">;

const NODE_W = 128;
const NODE_H = 88;
// Offset of the seal centre inside its node box.
const CENTRE: Point = { x: NODE_W / 2, y: SEAL_RADIUS };

const HANDLE_STYLE = { left: CENTRE.x, top: CENTRE.y, transform: "translate(-50%, -50%)", opacity: 0, pointerEvents: "none" } as const;

const Seal = memo(function Seal({ data }: NodeProps<SealNodeType>) {
  return (
    <div className="flex w-32 flex-col items-center gap-1" data-testid="rope-seal">
      <Handle id="s" type="source" position={Position.Top} style={HANDLE_STYLE} isConnectable={false} />
      <Handle id="t" type="target" position={Position.Top} style={HANDLE_STYLE} isConnectable={false} />
      <Monogram name={data.name} size={56} />
      <span className="max-w-36 bg-paper px-1 text-center text-small leading-tight text-ink">{data.name}</span>
    </div>
  );
});

const Rope = memo(function Rope({ id, data }: EdgeProps<RopeEdgeType>) {
  const { from, to, remaining, largest, ink, animate } = data as RopeEdgeData;
  const closed = remaining === 0n;
  const rope = ropeGeometry(from, to, closed ? 1 : ropeSlack(remaining, largest));
  const width = closed ? 1 : ropeWidth(remaining, largest);
  const move = animate ? `stroke-width ${THIN_MS}ms ease-in-out, d ${THIN_MS}ms ease-in-out` : undefined;
  const label = formatUnits(remaining);
  const labelW = label.length * 7.4 + 10;
  return (
    <g data-testid="rope" data-invoice={id} data-remaining={remaining.toString()} data-closed={closed}>
      <path
        d={rope.d}
        fill="none"
        strokeLinecap="round"
        style={{
          stroke: closed ? "var(--color-rule-strong)" : "var(--color-ink)",
          strokeWidth: width,
          strokeDasharray: closed ? "5 4" : undefined,
          transition: move,
        }}
      />
      {ink && (
        <path
          key={ink.key}
          className="rope-ink"
          d={rope.d}
          pathLength={1}
          fill="none"
          strokeLinecap="round"
          style={
            {
              stroke: "var(--color-green-ink)",
              strokeWidth: width + 0.5,
              "--rope-ink-ms": `${INK_MS / ink.count}ms`,
              "--rope-ink-delay": `${(INK_MS / ink.count) * ink.index}ms`,
              transition: move,
            } as React.CSSProperties
          }
        />
      )}
      {!closed && <circle cx={rope.tip.x} cy={rope.tip.y} r={1.5} style={{ fill: "var(--color-ink)" }} />}
      {!closed && (
        <>
        <rect
          x={rope.mid.x - labelW / 2}
          y={rope.mid.y - 9}
          width={labelW}
          height={18}
          rx={2}
          style={{ fill: "var(--color-paper)", stroke: "var(--color-rule)" }}
        />
        <text
          x={rope.mid.x}
          y={rope.mid.y + 4}
          textAnchor="middle"
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: 12,
            fill: "var(--color-ink)",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {label}
        </text>
        </>
      )}
    </g>
  );
});

const nodeTypes = { seal: Seal };
const edgeTypes = { rope: Rope };

export function RopeGraph({ nodes, invoices, cycles, playKey, onPlayed }: RopeGraphProps) {
  const reduce = useReducedMotion();
  // Playback state: which key has finished, and the amounts and ink while one plays.
  const [played, setPlayed] = useState<string | null>(null);
  const [live, setLive] = useState<{ remaining: Map<string, bigint>; ink: Map<string, { index: number; count: number; key: string }> } | null>(null);
  const onPlayedRef = useRef(onPlayed);
  onPlayedRef.current = onPlayed;

  const playing = playKey !== null && played !== playKey && !reduce && cycles !== null && cycles.length > 0;
  const before = useMemo(() => new Map(invoices.map((i) => [i.id, i.before])), [invoices]);

  // Before the first paint of a new playback the ropes must already be at their "before" state.
  useLayoutEffect(() => {
    if (playing) setLive({ remaining: new Map(before), ink: new Map() });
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
    let t = 0;
    frames.forEach((frame, i) => {
      at(t, () =>
        setLive((s) => ({
          remaining: s?.remaining ?? new Map(before),
          ink: new Map(frame.ink.map((x) => [x.invoice, { index: x.index, count: x.count, key: `${playKey}:${i}` }])),
        })),
      );
      t += INK_MS;
      at(t, () => setLive({ remaining: frame.remaining, ink: new Map() }));
      t += THIN_MS + (i === frames.length - 1 ? 0 : GAP_MS);
    });
    at(t, () => {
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

  const centres = useMemo(() => {
    const layout = circleLayout(nodes.length);
    return new Map(nodes.map((n, i) => [n.id, layout[i]!]));
  }, [nodes]);

  const largest = useMemo(() => invoices.reduce((m, i) => (i.before > m ? i.before : m), 0n), [invoices]);

  const flowNodes: SealNodeType[] = useMemo(
    () =>
      nodes.map((n) => {
        const c = centres.get(n.id)!;
        return {
          id: n.id,
          type: "seal",
          position: { x: c.x - CENTRE.x, y: c.y - CENTRE.y },
          data: { name: n.name },
          draggable: false,
          selectable: false,
          focusable: false,
          width: NODE_W,
          height: NODE_H,
        };
      }),
    [nodes, centres],
  );

  const showLive = playing && live !== null;
  const flowEdges: RopeEdgeType[] = useMemo(
    () =>
      invoices.flatMap((inv) => {
        const from = centres.get(inv.debtor);
        const to = centres.get(inv.seller);
        if (!from || !to) return [];
        return [
          {
            id: inv.id,
            type: "rope" as const,
            source: inv.debtor,
            target: inv.seller,
            sourceHandle: "s",
            targetHandle: "t",
            selectable: false,
            focusable: false,
            data: {
              from,
              to,
              remaining: showLive ? (live!.remaining.get(inv.id) ?? inv.before) : inv.after,
              largest,
              ink: showLive ? (live!.ink.get(inv.id) ?? null) : null,
              animate: !reduce,
            },
          },
        ];
      }),
    [invoices, centres, showLive, live, largest, reduce],
  );

  const open = invoices.filter((i) => i.after > 0n).length;
  // "done" stays once a closing has played in this view, also after the parent has dropped the key.
  const state = playing ? "playing" : played !== null ? "done" : "idle";

  return (
    <figure className="flex flex-col gap-2" data-testid="rope-graph" data-state={state} data-cycles={cycles?.length ?? 0}>
      <div className="h-[22rem] w-full" role="img" aria-label={`Debt graph: ${nodes.length} companies, ${open} invoices with something outstanding`}>
        <ReactFlow<SealNodeType, RopeEdgeType>
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          fitView
          fitViewOptions={{ padding: 0.12 }}
          minZoom={0.2}
          maxZoom={1.2}
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          panOnDrag={false}
          panOnScroll={false}
          zoomOnScroll={false}
          zoomOnPinch={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
          proOptions={{ hideAttribution: false }}
        />
      </div>
      <figcaption className="text-small text-ink-muted">
        A rope is an invoice from its debtor to its seller; it thins as it is set off. A dashed line is an invoice set off in full.
      </figcaption>
    </figure>
  );
}
