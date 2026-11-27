// Account names of an unknot instruction, in IDL order, read through the
// generated (IDL-driven) parsers. The relayer uses this to tell the `payer`
// position apart from every other account, so new instructions are covered
// as soon as `pnpm codama` regenerates the client.

import { type Address, type ReadonlyUint8Array } from "@solana/kit";
import {
  identifyUnknotInstruction,
  parseUnknotInstruction,
  UNKNOT_PROGRAM_ADDRESS,
  UnknotInstruction,
} from "./generated/index.ts";

/** More than any unknot instruction declares; the parsers ignore the rest. */
const PROBE_ACCOUNTS = 64;

/**
 * Names (camelCase, as in the generated client) of the named accounts of the
 * unknot instruction with this data, by position. Positions past the end are
 * remaining accounts. Returns null for unknown discriminators or data that
 * does not decode.
 */
export function unknotInstructionAccountNames(data: ReadonlyUint8Array): readonly string[] | null {
  const programAddress = UNKNOT_PROGRAM_ADDRESS as Address;
  try {
    const parsed = parseUnknotInstruction({
      programAddress,
      data,
      // Optional accounts are passed as the program address; their key still appears.
      accounts: Array.from({ length: PROBE_ACCOUNTS }, () => ({ address: programAddress, role: 0 as const })),
    });
    return Object.keys(parsed.accounts);
  } catch {
    return null;
  }
}

/**
 * Name of the unknot instruction with this data ("Claim", "CreateInvoice", …),
 * or null for an unknown discriminator.
 */
export function unknotInstructionName(data: ReadonlyUint8Array): string | null {
  try {
    return UnknotInstruction[identifyUnknotInstruction(data)];
  } catch {
    return null;
  }
}
