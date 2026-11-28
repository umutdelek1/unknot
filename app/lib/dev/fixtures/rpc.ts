// Development-only. Answers the JSON-RPC calls the screens make (through /api/rpc) from a fixture ledger, so the real
// read paths (lib/sandbox/chain.ts, lib/audit/read.ts, the round settlement scan) run unchanged against demo state.

import { getBase58Decoder, getBase58Encoder, getBase64Decoder, getBase64Encoder, type Address } from "@solana/kit";
import type { FixtureAccount, FixtureLedger } from "./simulate.ts";

const CLOCK = "SysvarC1ock11111111111111111111111111111111";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Filter = { dataSize?: number | string } | { memcmp: { offset: number | string; bytes: string; encoding?: string } };

export interface RpcCall {
  jsonrpc: "2.0";
  id: Json;
  method: string;
  params?: Json[];
}

function clockAccount(unix: number, slot: number): Uint8Array {
  const data = new Uint8Array(40);
  const view = new DataView(data.buffer);
  view.setBigUint64(0, BigInt(slot), true);
  view.setBigInt64(8, BigInt(unix - 3600), true);
  view.setBigUint64(16, 900n, true);
  view.setBigUint64(24, 901n, true);
  view.setBigInt64(32, BigInt(unix), true);
  return data;
}

function accountJson(account: FixtureAccount): Json {
  return {
    data: [getBase64Decoder().decode(account.data), "base64"],
    executable: false,
    lamports: 1_461_600 + account.data.length * 6_960,
    owner: account.owner,
    rentEpoch: 0,
    space: account.data.length,
  };
}

function matches(data: Uint8Array, filters: readonly Filter[]): boolean {
  return filters.every((f) => {
    if ("dataSize" in f && f.dataSize !== undefined) return data.length === Number(f.dataSize);
    if ("memcmp" in f) {
      const want = f.memcmp.encoding === "base64" ? new Uint8Array(getBase64Encoder().encode(f.memcmp.bytes)) : new Uint8Array(getBase58Encoder().encode(f.memcmp.bytes));
      const at = Number(f.memcmp.offset);
      return want.every((b, i) => data[at + i] === b);
    }
    return true;
  });
}

/** One JSON-RPC answer. `clock` is the chain time to report now. */
export function answer(ledger: FixtureLedger, call: RpcCall, clock: number): Json {
  const slot = (ledger.txs.at(-1)?.slot ?? 412_000_000) + 40;
  const p = call.params ?? [];
  const read = (address: string): Json => {
    if (address === CLOCK) return accountJson({ owner: "Sysvar1111111111111111111111111111111111111" as Address, data: clockAccount(clock, slot) });
    const a = ledger.accounts.get(address as Address);
    return a ? accountJson(a) : null;
  };
  const ok = (result: Json): Json => ({ jsonrpc: "2.0", id: call.id, result });
  switch (call.method) {
    case "getMultipleAccounts":
      return ok({ context: { slot }, value: ((p[0] as string[]) ?? []).map(read) });
    case "getAccountInfo":
      return ok({ context: { slot }, value: read(p[0] as string) });
    case "getProgramAccounts": {
      const config = (p[1] ?? {}) as { filters?: Filter[] };
      const out: Json[] = [];
      for (const [pubkey, account] of ledger.accounts) {
        if (account.owner !== p[0] || !matches(account.data, config.filters ?? [])) continue;
        out.push({ pubkey, account: accountJson(account) });
      }
      return ok(out);
    }
    case "getSignaturesForAddress": {
      const config = (p[1] ?? {}) as { limit?: number; before?: string };
      let list = ledger.txs.filter((t) => t.keys.includes(p[0] as Address)).reverse();
      if (config.before) {
        const i = list.findIndex((t) => t.signature === config.before);
        list = i < 0 ? [] : list.slice(i + 1);
      }
      return ok(
        list.slice(0, config.limit ?? 1000).map((t) => ({
          signature: t.signature,
          slot: t.slot,
          err: null,
          memo: null,
          blockTime: t.blockTime,
          confirmationStatus: "finalized",
        })),
      );
    }
    case "getTransaction": {
      const t = ledger.txs.find((x) => x.signature === p[0]);
      if (!t) return ok(null);
      return ok({
        slot: t.slot,
        blockTime: t.blockTime,
        version: 0,
        meta: {
          err: null,
          status: { Ok: null },
          fee: 5000,
          preBalances: [],
          postBalances: [],
          innerInstructions: [],
          logMessages: t.logs,
          preTokenBalances: [],
          postTokenBalances: [],
          rewards: [],
          loadedAddresses: { readonly: [], writable: [] },
          computeUnitsConsumed: 41210,
        },
        transaction: {
          signatures: [t.signature],
          message: {
            accountKeys: t.keys,
            header: { numRequiredSignatures: 1, numReadonlySignedAccounts: 0, numReadonlyUnsignedAccounts: 1 },
            instructions: [],
            recentBlockhash: getBase58Decoder().decode(new Uint8Array(32).fill(7)),
            addressTableLookups: [],
          },
        },
      });
    }
    case "getLatestBlockhash":
      return ok({ context: { slot }, value: { blockhash: getBase58Decoder().decode(new Uint8Array(32).fill(7)), lastValidBlockHeight: slot + 150 } });
    case "getSlot":
      return ok(slot);
    case "getBalance":
      return ok({ context: { slot }, value: 0 });
    default:
      return { jsonrpc: "2.0", id: call.id, error: { code: -32601, message: `fixture RPC: ${call.method} is not served` } };
  }
}
