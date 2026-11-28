// How the screens read the chain (DESIGN §7.12 "Devnet is slow"): the number of RPC calls per read, the light poll,
// a node that returns only some accounts, and the solver preview built from what the screen has already read.

import assert from "node:assert/strict";
import { test } from "node:test";
import { getAddressDecoder, getAddressEncoder, getBase64Decoder, type Address } from "@solana/kit";
import {
  deriveMemberRoundPda,
  deriveRoundPda,
  getClusterDecoder,
  getClusterEncoder,
  getClusterSize,
  getInvoiceDecoder,
  getInvoiceEncoder,
  getInvoiceSize,
  getMemberDecoder,
  getMemberEncoder,
  getMemberSize,
  getMemberRoundDecoder,
  getMemberRoundEncoder,
  getMemberRoundSize,
  getRoundDecoder,
  getRoundEncoder,
  getRoundSize,
  getInvoiceDiscriminatorBytes,
  getMemberDiscriminatorBytes,
  getMemberRoundDiscriminatorBytes,
  InvoiceStatus,
  UNKNOT_PROGRAM_ADDRESS,
} from "@unknot/client";
import { CLOCK_SYSVAR, readChain, type BrowserRpc } from "../lib/sandbox/chain.ts";
import { previewDigest, previewOf, snapshotFromView, solvePreview, VIEW_FRESH_MS } from "../lib/sandbox/round.ts";

const EUR = 1_000_000n;
const addr = (n: number): Address => getAddressDecoder().decode(new Uint8Array(32).fill(n));
const b64 = (bytes: Uint8Array) => getBase64Decoder().decode(bytes);
const account = (bytes: Uint8Array, owner: Address = UNKNOT_PROGRAM_ADDRESS) => ({ owner, data: [b64(bytes), "base64"] as const, lamports: 1n, executable: false, space: BigInt(bytes.length) });

const CLUSTER = addr(1);
const MEMBERS = [addr(11), addr(12), addr(13)];
const NOW = 1_800_000_000n;

/** A cluster with three members, a funded round (cutoff NOW, funding window open) and a loop of three invoices M0→M1→M2→M0. */
async function world(invoiceCount: number) {
  const [round] = await deriveRoundPda(CLUSTER, 1n);
  const cluster = { ...getClusterDecoder().decode(new Uint8Array(getClusterSize())), activeRound: 1n, roundCounter: 1n, eligibilityDelayS: 0n };
  const roundData = { ...getRoundDecoder().decode(new Uint8Array(getRoundSize())), id: 1n, cluster: CLUSTER, cutoffTs: NOW, fundingDeadline: NOW + 30n, settleDeadline: NOW + 630n };
  const members = MEMBERS.map((a) => ({ address: a, data: { ...getMemberDecoder().decode(new Uint8Array(getMemberSize())), cluster: CLUSTER, opsKey: addr(90), admin: addr(91), payoutOwner: addr(92) } }));
  const mrs = await Promise.all(
    members.map(async (m) => ({
      address: (await deriveMemberRoundPda(round, m.address))[0],
      data: { ...getMemberRoundDecoder().decode(new Uint8Array(getMemberRoundSize())), round, member: m.address, budget: 0n },
    })),
  );
  const invoices = Array.from({ length: invoiceCount }, (_, i) => ({
    address: addr(40 + i),
    data: {
      ...getInvoiceDecoder().decode(new Uint8Array(getInvoiceSize())),
      cluster: CLUSTER,
      debtor: MEMBERS[i % 3]!,
      seller: MEMBERS[(i + 1) % 3]!,
      amount: BigInt(1_000 * (i + 1)) * EUR,
      outstanding: BigInt(1_000 * (i + 1)) * EUR,
      status: InvoiceStatus.Accepted,
      acceptedAt: 1n,
      dueTs: 2n,
    },
  }));
  const raw = new Map<string, ReturnType<typeof account>>();
  const clock = new Uint8Array(40);
  new DataView(clock.buffer).setBigInt64(32, NOW + 5n, true);
  raw.set(CLOCK_SYSVAR, account(clock, addr(2)));
  raw.set(CLUSTER, account(new Uint8Array(getClusterEncoder().encode(cluster))));
  raw.set(round, account(new Uint8Array(getRoundEncoder().encode(roundData))));
  for (const m of members) raw.set(m.address, account(new Uint8Array(getMemberEncoder().encode(m.data))));
  for (const mr of mrs) raw.set(mr.address, account(new Uint8Array(getMemberRoundEncoder().encode(mr.data))));
  for (const inv of invoices) raw.set(inv.address, account(new Uint8Array(getInvoiceEncoder().encode(inv.data))));
  return { round, raw, members, mrs, invoices };
}

/** A node that counts the calls it receives. `scanReturns` limits how many accounts getProgramAccounts answers with. */
function fakeRpc(raw: Map<string, ReturnType<typeof account>>, scanReturns = Infinity) {
  const calls: string[] = [];
  const bytesOf = (a: string) => new Uint8Array(Buffer.from(raw.get(a)!.data[0], "base64"));
  const sameDisc = (a: string, d: Uint8Array) => bytesOf(a).subarray(0, 8).every((v, i) => v === d[i]);
  const send = <T,>(v: T) => ({ send: async () => v });
  const rpc = {
    getMultipleAccounts: (addresses: Address[]) => {
      calls.push(`getMultipleAccounts(${addresses.length})`);
      return send({ value: addresses.map((a) => raw.get(a) ?? null) });
    },
    getAccountInfo: (a: Address) => {
      calls.push("getAccountInfo");
      return send({ value: raw.get(a) ?? null });
    },
    getProgramAccounts: (_p: Address, cfg: { filters: { dataSize?: bigint; memcmp?: { offset: bigint; bytes: string } }[] }) => {
      calls.push("getProgramAccounts");
      const size = cfg.filters.find((f) => f.dataSize !== undefined)!.dataSize!;
      const disc = size === BigInt(getInvoiceSize()) ? new Uint8Array(getInvoiceDiscriminatorBytes()) : size === BigInt(getMemberSize()) ? new Uint8Array(getMemberDiscriminatorBytes()) : new Uint8Array(getMemberRoundDiscriminatorBytes());
      const back = cfg.filters.find((f) => f.memcmp?.offset === 8n)!.memcmp!.bytes;
      const hits = [...raw.keys()].filter((a) => a !== CLOCK_SYSVAR && bytesOf(a).length === Number(size) && sameDisc(a, disc) && Buffer.from(bytesOf(a).subarray(8, 40)).equals(Buffer.from(bs58(back)))).slice(0, scanReturns);
      return send(hits.map((a) => ({ pubkey: a, account: raw.get(a)! })));
    },
  };
  return { rpc: rpc as unknown as BrowserRpc, calls };
}
const bs58 = (a: string) => new Uint8Array(getAddressEncoder().encode(a as Address));

test("the first (full) read scans the program; the light poll after it is one getMultipleAccounts call", async () => {
  const w = await world(6);
  const { rpc, calls } = fakeRpc(w.raw);
  const first = await readChain(rpc, CLUSTER, null);
  assert.equal(first.invoices.length, 6);
  assert.equal(first.members.length, 3);
  assert.equal(first.memberRounds.length, 3);
  assert.equal(first.round?.address, w.round);
  assert.ok(calls.includes("getProgramAccounts"));

  calls.length = 0;
  const light = await readChain(rpc, CLUSTER, first, false, { light: true });
  assert.deepEqual(calls, [`getMultipleAccounts(${2 + 1 + 3 + 6})`], "clock, cluster, round, three MemberRounds and six invoices in one call");
  assert.equal(light.invoices.length, 6);
  assert.equal(light.memberRounds.length, 3);
  assert.equal(light.round?.address, w.round);
  assert.equal(light.chainTime, Number(NOW + 5n));
  const byAddress = (v: typeof light) => v.invoices.map((i) => `${i.address}:${i.data.outstanding}`).sort();
  assert.deepEqual(byAddress(light), byAddress(first), "the light read returns what the full read did");
});

test("a light poll after a round has just opened reads the round's accounts in a second call", async () => {
  const w = await world(4);
  const { rpc, calls } = fakeRpc(w.raw);
  const first = await readChain(rpc, CLUSTER, null);
  // The previous view had no round yet: the round's accounts are read in a second call.
  const noRound = { ...first, round: null, memberRounds: [] };
  calls.length = 0;
  const light = await readChain(rpc, CLUSTER, noRound, false, { light: true });
  assert.equal(calls.length, 2);
  assert.equal(light.round?.address, w.round);
  assert.equal(light.memberRounds.length, 3);
});

test("a node that returns only part of the invoices cannot make a partial read: known invoices are read directly", async () => {
  const w = await world(10);
  const { rpc, calls } = fakeRpc(w.raw, 5);
  const known = w.invoices.map((i) => i.address);
  const view = await readChain(rpc, CLUSTER, null, false, { known });
  assert.equal(view.invoices.length, 10, "all ten, although the scan answered with five");
  assert.ok(calls.some((c) => c.startsWith("getMultipleAccounts")));
  // Without the notes the scan's five is all there is: that is what the screens must not show as final.
  const partial = await readChain(fakeRpc(w.raw, 5).rpc, CLUSTER, null);
  assert.equal(partial.invoices.length, 5);
});

test("an account of another owner, or of another cluster, is never taken for one of this cluster's invoices", async () => {
  const w = await world(3);
  const stranger = new Map(w.raw);
  const a = w.invoices[0]!.address;
  stranger.set(a, { ...w.raw.get(a)!, owner: addr(3) });
  const other = getInvoiceEncoder().encode({ ...w.invoices[1]!.data, cluster: addr(77) });
  stranger.set(w.invoices[1]!.address, account(new Uint8Array(other)));
  const { rpc } = fakeRpc(stranger);
  const first = await readChain(rpc, CLUSTER, null);
  const light = await readChain(rpc, CLUSTER, first, false, { light: true, known: w.invoices.map((i) => i.address) });
  assert.deepEqual(light.invoices.map((i) => i.address), [w.invoices[2]!.address]);
});

test("Solve reuses the screen's reading: no RPC call for a fresh view, one for an old view, and the plan is the same", async () => {
  const w = await world(6);
  const { rpc, calls } = fakeRpc(w.raw);
  const view = await readChain(rpc, CLUSTER, null);

  calls.length = 0;
  const reused = await solvePreview(rpc, w.round, view, [], view.readAt + 1_000);
  assert.deepEqual(calls, [], "no call at all");

  const old = await solvePreview(rpc, w.round, view, [], view.readAt + VIEW_FRESH_MS + 1);
  assert.deepEqual(calls, [`getMultipleAccounts(${2 + 1 + 3 + 6})`], "one light read renews an old view");

  calls.length = 0;
  const fromScratch = await solvePreview(rpc, w.round);
  assert.equal(calls.filter((c) => c === "getProgramAccounts").length, 2, "without a view the whole snapshot is scanned");
  assert.ok(reused.plan.result.closed > 0n, "the loop of invoices is closed");
  assert.equal(reused.plan.result.closed, fromScratch.plan.result.closed);
  assert.equal(old.plan.result.closed, fromScratch.plan.result.closed);
  assert.deepEqual(reused.plan.args, fromScratch.plan.args);
  assert.equal(reused.digest, fromScratch.digest, "the same input has the same fingerprint, however it was read");
});

test("a preview is out of date when a budget or an invoice changes, and only then", async () => {
  const w = await world(6);
  const { rpc } = fakeRpc(w.raw);
  const view = await readChain(rpc, CLUSTER, null);
  const snap = snapshotFromView(view)!;
  const base = previewOf(snap);
  assert.equal(previewDigest({ ...snap }), base.digest, "reading again changes nothing");
  assert.equal(previewDigest({ ...snap, memberRounds: [...snap.memberRounds].reverse(), invoices: [...snap.invoices].reverse() }), base.digest, "order does not matter");

  const richer = { ...snap, memberRounds: snap.memberRounds.map((m, i) => (i === 0 ? { ...m, data: { ...m.data, budget: m.data.budget + EUR } } : m)) };
  assert.notEqual(previewDigest(richer), base.digest, "a changed budget");
  const paid = { ...snap, invoices: snap.invoices.map((inv, i) => (i === 0 ? { ...inv, data: { ...inv.data, outstanding: inv.data.outstanding - EUR } } : inv)) };
  assert.notEqual(previewDigest(paid), base.digest, "a changed invoice");
  assert.notEqual(previewOf(paid).plan.result.closed, base.plan.result.closed, "and the plan really differs");
});
