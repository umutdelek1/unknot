// Inner instructions from simulateTransaction, normalized for the relayer policy.
//
// Agave answers `innerInstructions: true` with whatever form it can: compiled
// (`programIdIndex`, `accounts` as indices), partially decoded (`programId`, `accounts` as
// addresses) or, for System, SPL Token and the ATA program, jsonParsed (`parsed.type`,
// `parsed.info` with named fields and no account list). The policy needs "which account
// positions hold the relayer, and which instruction is this", so every form is mapped back to
// the compiled shape. Account indices refer to the transaction's static account keys; an
// address that is not among them gets -1 (it can never be the relayer at index 0).

import { getBase58Decoder, isAddress, type Address } from "@solana/kit";
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_2022_PROGRAM, TOKEN_PROGRAM, type SimulatedInnerInstruction } from "./relay-policy.ts";

const base58 = getBase58Decoder();
const encode = (bytes: number[]): string => base58.decode(Uint8Array.from(bytes));
const u32le = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

/** A tag no policy rule accepts: used for instruction types we cannot map, so they are judged by account presence alone. */
const UNKNOWN_TAG = [0xff, 0xff, 0xff, 0xff];

interface RawInner {
  stackHeight?: number | null;
  // compiled
  programIdIndex?: number;
  accounts?: readonly (number | string)[];
  data?: string;
  // partially decoded and parsed
  programId?: string;
  parsed?: { type?: string; info?: Record<string, unknown> } | string;
  program?: string;
}

/** Every address-valued string in an `info` object, in field order (arrays flattened). */
function addressesIn(info: Record<string, unknown> | undefined): string[] {
  const out: string[] = [];
  const visit = (v: unknown) => {
    if (typeof v === "string") {
      if (isAddress(v)) out.push(v);
    } else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") Object.values(v).forEach(visit);
  };
  visit(info);
  return out;
}

const pick = (info: Record<string, unknown>, ...fields: string[]): string[] =>
  fields.map((f) => info[f]).filter((v): v is string => typeof v === "string");

/** (accounts, data) of a jsonParsed instruction in its original positional layout, where we know it. */
function fromParsed(programId: string, type: string, info: Record<string, unknown>): { accounts: string[]; data: number[] } {
  if (programId === SYSTEM_PROGRAM) {
    if (type === "createAccount") return { accounts: pick(info, "source", "newAccount"), data: u32le(0) };
    if (type === "transfer") return { accounts: pick(info, "source", "destination"), data: u32le(2) };
  }
  if (programId === ATA_PROGRAM && (type === "create" || type === "createIdempotent")) {
    return {
      accounts: pick(info, "source", "account", "wallet", "mint", "systemProgram", "tokenProgram"),
      data: [type === "create" ? 0 : 1],
    };
  }
  // SPL Token / Token-2022 and anything else: the policy only asks whether the relayer is among the accounts.
  return { accounts: addressesIn(info), data: programId === TOKEN_PROGRAM || programId === TOKEN_2022_PROGRAM ? [0] : UNKNOWN_TAG };
}

export function normalizeInnerInstruction(raw: RawInner, keys: readonly Address[]): SimulatedInnerInstruction {
  const indexOf = (a: string) => keys.indexOf(a as Address);
  const stackHeight = raw.stackHeight ?? null;

  if (typeof raw.programIdIndex === "number") {
    return {
      programIdIndex: raw.programIdIndex,
      accounts: (raw.accounts ?? []).map((a) => (typeof a === "number" ? a : indexOf(a))),
      data: raw.data ?? "",
      stackHeight,
    };
  }
  const programId = raw.programId ?? "";
  if (raw.parsed && typeof raw.parsed === "object") {
    const { accounts, data } = fromParsed(programId, raw.parsed.type ?? "", raw.parsed.info ?? {});
    return { programIdIndex: indexOf(programId), accounts: accounts.map(indexOf), data: encode(data), stackHeight };
  }
  // partially decoded: addresses and base58 data as sent
  return {
    programIdIndex: indexOf(programId),
    accounts: (raw.accounts ?? []).map((a) => (typeof a === "number" ? a : indexOf(a))),
    data: raw.data ?? "",
    stackHeight,
  };
}
