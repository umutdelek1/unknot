// Development-only. Turns this browser tab into a fixture: it stores the fixture cluster's keys and token where the
// sandbox looks for them, and answers the app's /api/* calls from the simulated ledger (simulate.ts, rpc.ts). It runs
// when the fixture page's module loads, before React reads storage, and puts the tab's storage back on page hide.

import { STORAGE_KEY, UNKNOT_PROGRAM_ADDRESS } from "@unknot/client";
import { LANGUAGE_STORAGE_KEY, LANGUAGES, type Language } from "../../i18n.ts";
import { clearMeta, noteInvoice, recordTx } from "../../sandbox/meta.ts";
import { SANDBOX_TOKEN_KEY } from "../../sandbox/token.ts";
import { fixtureScreen, fixturesEnabled, type FixtureScreen, type FixtureStage } from "./gate.ts";
import { answer, type RpcCall } from "./rpc.ts";
import { buildWorld, fixtureSandboxState, FIXTURE_TOKEN, type FixtureLedger, type FixtureWorld, type Manifest } from "./simulate.ts";

const META_KEY = "unknot:sandbox:meta:v1";
/** Reads after which the "devnet-slow" fixture stops answering. */
const SLOW_AFTER_CALLS = 6;
/** Answer delays that look like a quick devnet node. */
const RPC_DELAY_MS = 40;
const SEND_DELAY_MS = 900;

let installed: string | null = null;

export interface Installed {
  screen: FixtureScreen;
  /** Resolves when the ledger is built and the browser notes are written. */
  ready: Promise<FixtureLedger | null>;
}

const NEXT: Partial<Record<FixtureStage, FixtureStage>> = { "round1-closed": "round1-settled", "round2-closed": "round2-settled" };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function installFixture(id: string): Installed | null {
  if (!fixturesEnabled() || typeof window === "undefined") return null;
  const screen = fixtureScreen(id);
  if (!screen) return null;
  if (installed === id) return { screen, ready: Promise.resolve(null) };
  installed = id;

  // 1. Storage: the fixture cluster's keys and token (or none for the welcome screens), the language from ?lang=.
  const saved = [STORAGE_KEY, SANDBOX_TOKEN_KEY, META_KEY, LANGUAGE_STORAGE_KEY].map((k) => [k, localStorage.getItem(k)] as const);
  window.addEventListener("pagehide", () => {
    for (const [k, v] of saved) {
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    }
  });
  const params = new URLSearchParams(location.search);
  const lang = params.get("lang");
  if (lang && (LANGUAGES as readonly string[]).includes(lang)) localStorage.setItem(LANGUAGE_STORAGE_KEY, lang as Language);
  const state = fixtureSandboxState();
  clearMeta();
  if (screen.stage === "none") {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(SANDBOX_TOKEN_KEY);
  } else {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    localStorage.setItem(SANDBOX_TOKEN_KEY, JSON.stringify({ cluster: state.cluster, token: FIXTURE_TOKEN }));
  }
  // 2. The ledger.
  const realFetch = window.fetch.bind(window);
  let stage = screen.stage;
  let world: FixtureWorld | null = null;
  let ledger: FixtureLedger | null = null;
  let clockBase = 0;
  let clockAt = 0;
  const clock = () => clockBase + Math.floor((performance.now() - clockAt) / 1000);
  const notes = (l: FixtureLedger) => {
    for (const [address, invoiceNo] of Object.entries(l.invoiceNumbers)) noteInvoice(l.cluster, address, { invoiceNo, fileSeller: null, fileBuyer: null });
    for (const t of l.txs) if (t.note) recordTx(l.cluster, { ...t.note, signature: t.signature, time: t.blockTime });
  };
  const ready = (async () => {
    const manifest = (await (await realFetch("/demo-ubl/manifest.json", { cache: "no-store" })).json()) as Manifest;
    world = await buildWorld(manifest);
    ledger = world.stage(stage);
    clockBase = ledger.now;
    clockAt = performance.now();
    if (stage !== "none") notes(ledger);
    return ledger;
  })();

  // 3. The server: /api/* answered here, everything else goes out as usual.
  let rpcCalls = 0;
  const handle = async (path: string, init?: RequestInit): Promise<Response> => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null;
    if (path === "/api/sandbox/config") {
      await ready;
      return json({ program: UNKNOT_PROGRAM_ADDRESS, relayer: world!.relayer, mint: world!.mint, network: "devnet", relayerLamports: "4870000000", relayerLow: false });
    }
    if (path === "/api/rpc") {
      if (screen.network === "hang") return new Promise<Response>(() => {});
      rpcCalls += 1;
      if (screen.network === "slow" && rpcCalls > SLOW_AFTER_CALLS) {
        await wait(1500);
        return json({ error: "RPC_UNAVAILABLE", message: "Devnet did not answer." }, 502);
      }
      // After a settle the fixture serves the next stage's ledger (`ledger` is replaced), not the one it started with.
      const l = (await ready) && ledger;
      await wait(RPC_DELAY_MS);
      const calls = Array.isArray(body) ? (body as RpcCall[]) : [body as RpcCall];
      const out = calls.map((c) => answer(l!, c, clock()));
      return json(Array.isArray(body) ? out : out[0]);
    }
    if (path === "/api/sandbox/cluster" && screen.network === "create-fails") {
      await wait(SEND_DELAY_MS);
      return json({ error: "RPC_UNAVAILABLE", message: "Devnet did not answer in time." }, 503);
    }
    if (path === "/api/solver/settle") {
      await ready;
      const next = NEXT[stage];
      if (!next || !world) return json({ error: "WRONG_PHASE", message: "Nothing to settle in this fixture." }, 409);
      await wait(SEND_DELAY_MS);
      stage = next;
      ledger = world.stage(stage);
      notes(ledger);
      const settleTx = [...ledger.txs].reverse().find((t) => t.note?.kind === "settle")!;
      return json({ signature: settleTx.signature, closed: "0", cashUsed: "0" });
    }
    if (path === "/api/attack") {
      await ready;
      await wait(SEND_DELAY_MS);
      const scenario = (body as { scenario?: string } | null)?.scenario === "ineligible" ? "ineligible" : "overbudget";
      const error = scenario === "overbudget" ? "BudgetDeficit" : "NotYetEligible";
      return json({ scenario, error, logs: [`Program ${UNKNOT_PROGRAM_ADDRESS} failed: ${error}`], signature: null });
    }
    await wait(SEND_DELAY_MS);
    return json({ error: "FIXTURE", message: "This fixture does not send transactions." }, 503);
  };

  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
    return handle(url.pathname, init);
  };
  return { screen, ready: ready.then(() => ledger) };
}
