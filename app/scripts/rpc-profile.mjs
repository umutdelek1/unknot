#!/usr/bin/env node
// Profile of the app's chain reads: how many JSON-RPC calls each read path makes and how long each takes, against
// any app's /api/rpc proxy (read-only: nothing is written). Default target is the local app; for the live demo:
//
//   node scripts/rpc-profile.mjs https://unknot-umut-28c4.vercel.app            (latest round found on the program)
//   node scripts/rpc-profile.mjs <app-url> <round-address>                      (a specific round)
//
// Paths: "solve" (what Solve does), "poll" (one 3 s poll of the cluster/round screens), "audit" (one audit read).
// A path is run `RUNS` times (default 3); calls are counted per method with each call's wall time.

import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

const base = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const wantedRound = process.argv[3];
const RUNS = Number(process.env.RUNS ?? 3);
const url = `${base}/api/rpc`;

// Count and time every JSON-RPC call the kit client makes.
let calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (target !== url) return realFetch(input, init);
  let method = "?";
  try {
    method = JSON.parse(init.body).method;
  } catch {}
  const t0 = performance.now();
  const res = await realFetch(input, init);
  const body = await res.text();
  calls.push({ method, ms: performance.now() - t0, bytes: body.length });
  return new Response(body, { status: res.status, headers: res.headers });
};

const { createSolanaRpc, getBase64Encoder } = await import("@solana/kit");
const client = await import("@unknot/client");
const rpc = createSolanaRpc(url);

async function timed(label, fn) {
  const rows = [];
  for (let i = 0; i < RUNS; i++) {
    calls = [];
    const t0 = performance.now();
    await fn();
    rows.push({ total: performance.now() - t0, calls });
  }
  const med = [...rows].sort((a, b) => a.total - b.total)[Math.floor(rows.length / 2)];
  const per = {};
  for (const c of med.calls) (per[c.method] ??= []).push(c.ms);
  const detail = Object.entries(per).map(([m, v]) => `${m} ×${v.length} (${v.map((x) => (x / 1000).toFixed(2)).join("s, ")}s)`).join("; ");
  console.log(`${label.padEnd(22)} runs ${rows.map((r) => (r.total / 1000).toFixed(2) + "s").join(" / ")}  median ${(med.total / 1000).toFixed(2)}s  ${med.calls.length} calls: ${detail}`);
}

// Find a round: the one asked for, else the latest (highest id) round of the program.
let roundAddress = wantedRound;
if (!roundAddress) {
  const b58 = (await import("@solana/kit")).getBase58Decoder();
  const rounds = await rpc
    .getProgramAccounts(client.UNKNOT_PROGRAM_ADDRESS, {
      encoding: "base64",
      commitment: "confirmed",
      filters: [
        { dataSize: BigInt(client.getRoundSize()) },
        { memcmp: { offset: 0n, bytes: b58.decode(new Uint8Array(client.getRoundDiscriminatorBytes())), encoding: "base58" } },
      ],
    })
    .send();
  const decoded = rounds.map((r) => ({ address: r.pubkey, data: client.getRoundDecoder().decode(new Uint8Array(getBase64Encoder().encode(r.account.data[0]))) }));
  decoded.sort((a, b) => Number(b.data.cutoffTs - a.data.cutoffTs));
  console.log(`program has ${decoded.length} rounds; using ${decoded[0]?.address}`);
  roundAddress = decoded[0]?.address;
}
if (!roundAddress) throw new Error("no round found");
const round = await client.fetchMaybeRound(rpc, roundAddress, { commitment: "confirmed" });
const clusterAddress = round.data.cluster;
console.log(`target ${base}, cluster ${clusterAddress}, round ${roundAddress}\n`);

const { readChain } = await import("../lib/sandbox/chain.ts");
const { readAudit } = await import("../lib/audit/read.ts");
const { solvePreview } = await import("../lib/sandbox/round.ts");
const only = (process.env.ONLY ?? "solve,poll,poll-steady,poll-light,solve-view,audit").split(",");
const label = process.env.LABEL ? ` ${process.env.LABEL}` : "";

if (only.includes("solve")) await timed(`solve (before)${label}`, () => client.fetchRoundSnapshot(rpc, roundAddress));
// A poll with nothing known yet (first read of a screen) and the steady state (members cached from the previous read).
if (only.includes("poll")) await timed(`poll first${label}`, () => readChain(rpc, clusterAddress, null));
if (only.includes("poll-steady")) {
  const prev = await readChain(rpc, clusterAddress, null);
  await timed(`poll steady${label}`, () => readChain(rpc, clusterAddress, prev));
}
// After: the 3 s poll as one getMultipleAccounts over known accounts, and Solve from the screen's own reading.
if (only.includes("poll-light")) {
  const prev = await readChain(rpc, clusterAddress, null);
  await timed(`poll light${label}`, () => readChain(rpc, clusterAddress, prev, false, { light: true, known: prev.invoices.map((i) => i.address) }));
}
if (only.includes("solve-view")) {
  const view = await readChain(rpc, clusterAddress, null);
  await timed(`solve from view${label}`, () => solvePreview(rpc, roundAddress, view, [], view.readAt + 1000));
}
if (only.includes("audit")) await timed(`audit${label}`, () => readAudit(rpc, roundAddress));
