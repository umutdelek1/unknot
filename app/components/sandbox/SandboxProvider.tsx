"use client";

// Shared state of the sandbox screens: the server config, this browser's keys and cluster token, the chain
// view (polled every 3 s, paused while the tab is hidden) and the chain clock that runs between polls.

import type { Address } from "@solana/kit";
import {
  readSandbox,
  sandboxSigners,
  type MemberSigners,
  type SandboxRole,
  type SandboxState,
} from "@unknot/client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getConfig, type SandboxConfig } from "@/lib/sandbox/api";
import { browserRpc, chainNow, ClusterNotFound, readChain, type BrowserRpc, type ChainView } from "@/lib/sandbox/chain";
import { useMeta, type Meta } from "@/lib/sandbox/meta";
import type { ClusterHandle } from "@/lib/sandbox/setup";
import { readToken } from "@/lib/sandbox/token";
import { makeTxContext, type TxContext } from "@/lib/sandbox/tx";
import { setExplorerLocalUrl } from "@/lib/explorer";

/** Chain reads are sparse on purpose (public devnet limits). */
const POLL_MS = 3_000;

export interface Sandbox {
  config: SandboxConfig | null;
  configError: string | null;
  rpc: BrowserRpc | null;
  tx: TxContext | null;
  cluster: Address | null;
  signers: Record<SandboxRole, MemberSigners> | null;
  token: string | null;
  view: ChainView | null;
  /** Chain time now (unix seconds), ticking each second between polls; null until the first read. */
  now: number | null;
  /** True while reads fail (the "Devnet is slow to answer" strip). */
  slow: boolean;
  /** The cluster is unreadable for good (wrong chain or never created), not just slow. */
  missing: boolean;
  /** False until this browser's stored keys have been read. */
  ready: boolean;
  meta: Meta | null;
  refresh: (refreshMembers?: boolean) => Promise<void>;
  /** True while the closing animation of the rope graph plays: the logo's knot opens only when it has finished. */
  closing: boolean;
  setClosing: (closing: boolean) => void;
  /** Switch to a cluster that was just created (keys, token, cluster). */
  adopt: (result: ClusterHandle) => void;
}

const Ctx = createContext<Sandbox | null>(null);

export function useSandbox(): Sandbox {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSandbox outside SandboxProvider");
  return v;
}

export function SandboxProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<SandboxConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [state, setState] = useState<SandboxState | null>(null);
  const [signers, setSigners] = useState<Record<SandboxRole, MemberSigners> | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<ChainView | null>(null);
  const [slow, setSlow] = useState(false);
  const [missing, setMissing] = useState(false);
  const [tick, setTick] = useState(0);
  const [closing, setClosing] = useState(false);

  const rpc = useMemo(() => (typeof window === "undefined" ? null : browserRpc()), []);
  const viewRef = useRef<ChainView | null>(null);
  const cluster = state?.cluster ?? null;

  // Config from the server (relayer address, mint, network label).
  useEffect(() => {
    let live = true;
    getConfig()
      .then((c) => {
        if (!live) return;
        setConfig(c);
        setExplorerLocalUrl(c.network === "localnet" ? "http://localhost:8899" : null);
      })
      .catch((e: unknown) => live && setConfigError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);

  // This browser's keys, token and cluster.
  useEffect(() => {
    let live = true;
    const stored = readSandbox();
    if (!stored || !stored.cluster) {
      setReady(true);
      return;
    }
    sandboxSigners(stored)
      .then((s) => {
        if (!live) return;
        setState(stored);
        setSigners(s);
        setToken(readToken(stored.cluster));
      })
      .finally(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []);

  const refresh = useCallback(
    async (refreshMembers = false) => {
      if (!rpc || !cluster) return;
      try {
        const next = await readChain(rpc, cluster, viewRef.current, refreshMembers);
        viewRef.current = next;
        setView(next);
        setSlow(false);
        setMissing(false);
      } catch (e) {
        if (e instanceof ClusterNotFound) setMissing(true);
        else setSlow(true);
      }
    },
    [rpc, cluster],
  );

  // Poll every POLL_MS; stop while the tab is hidden and read at once when it comes back.
  useEffect(() => {
    if (!cluster) {
      viewRef.current = null;
      setView(null);
      return;
    }
    let stopped = false;
    let timer: number | undefined;
    const loop = async () => {
      window.clearTimeout(timer);
      if (stopped || document.hidden) return;
      await refresh();
      if (!stopped && !document.hidden) timer = window.setTimeout(loop, POLL_MS);
    };
    const onVisibility = () => {
      if (!document.hidden) void loop();
    };
    document.addEventListener("visibilitychange", onVisibility);
    void loop();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [cluster, refresh]);

  // The chain clock between polls.
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  const now = useMemo(() => chainNow(view), [view, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const meta = useMeta(cluster);
  const tx = useMemo(() => (rpc && config ? makeTxContext(rpc, config.relayer) : null), [rpc, config]);

  const adopt = useCallback((r: ClusterHandle) => {
    viewRef.current = null;
    setView(null);
    setState(r.state);
    setSigners(r.signers);
    setToken(r.token);
    setMissing(false);
  }, []);

  const value: Sandbox = {
    config,
    configError,
    rpc,
    tx,
    cluster,
    signers,
    token,
    view,
    now,
    slow,
    missing,
    ready,
    meta,
    refresh,
    closing,
    setClosing,
    adopt,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
