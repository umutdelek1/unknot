// PDA and ATA derivation, byte-for-byte the seeds in programs/unknot
// (src/constants.rs and the `seeds = [...]` constraints of each instruction).
// test/pdas.test.ts checks every helper against the seeds Codama read from the IDL.

import {
  getAddressEncoder,
  getProgramDerivedAddress,
  getU64Encoder,
  getUtf8Encoder,
  type Address,
  type ProgramDerivedAddress,
  type ReadonlyUint8Array,
} from "@solana/kit";
import { UNKNOT_PROGRAM_ADDRESS } from "./generated/index.ts";

export const ASSOCIATED_TOKEN_PROGRAM_ADDRESS =
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" as Address<"ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL">;
export const TOKEN_PROGRAM_ADDRESS =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address<"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA">;
export const TOKEN_2022_PROGRAM_ADDRESS =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" as Address<"TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb">;

/** Seed prefixes, same as `CLUSTER_SEED` … `MEMBER_ROUND_SEED` in programs/unknot/src/constants.rs. */
export const SEED = {
  cluster: "cluster",
  member: "member",
  invoice: "inv",
  round: "round",
  memberRound: "mr",
} as const;

const utf8 = getUtf8Encoder();
const addr = getAddressEncoder();
const u64 = getU64Encoder(); // little-endian, like `to_le_bytes()`

function bytes32(value: ReadonlyUint8Array, what: string): ReadonlyUint8Array {
  if (value.length !== 32) throw new Error(`${what} must be 32 bytes, got ${value.length}`);
  return value;
}

/** ["cluster", operator, cluster_id (u64 LE)] */
export async function deriveClusterPda(
  operator: Address,
  clusterId: bigint | number,
  programAddress: Address = UNKNOT_PROGRAM_ADDRESS,
): Promise<ProgramDerivedAddress> {
  return getProgramDerivedAddress({
    programAddress,
    seeds: [utf8.encode(SEED.cluster), addr.encode(operator), u64.encode(clusterId)],
  });
}

/** ["member", cluster, vat_hash]; vat_hash = sha256(normalized VAT), see `vatHash` in @unknot/ubl. */
export async function deriveMemberPda(
  cluster: Address,
  vatHash: ReadonlyUint8Array,
  programAddress: Address = UNKNOT_PROGRAM_ADDRESS,
): Promise<ProgramDerivedAddress> {
  return getProgramDerivedAddress({
    programAddress,
    seeds: [utf8.encode(SEED.member), addr.encode(cluster), bytes32(vatHash, "vatHash")],
  });
}

/** ["inv", cluster, seller Member, inv_key]; inv_key from `invKey` in @unknot/ubl. */
export async function deriveInvoicePda(
  cluster: Address,
  sellerMember: Address,
  invKey: ReadonlyUint8Array,
  programAddress: Address = UNKNOT_PROGRAM_ADDRESS,
): Promise<ProgramDerivedAddress> {
  return getProgramDerivedAddress({
    programAddress,
    seeds: [
      utf8.encode(SEED.invoice),
      addr.encode(cluster),
      addr.encode(sellerMember),
      bytes32(invKey, "invKey"),
    ],
  });
}

/**
 * ["round", cluster, round_id (u64 LE)]. `open_round` creates round
 * `cluster.round_counter + 1`; the caller cannot choose the id.
 */
export async function deriveRoundPda(
  cluster: Address,
  roundId: bigint | number,
  programAddress: Address = UNKNOT_PROGRAM_ADDRESS,
): Promise<ProgramDerivedAddress> {
  return getProgramDerivedAddress({
    programAddress,
    seeds: [utf8.encode(SEED.round), addr.encode(cluster), u64.encode(roundId)],
  });
}

/** ["mr", round, member] */
export async function deriveMemberRoundPda(
  round: Address,
  member: Address,
  programAddress: Address = UNKNOT_PROGRAM_ADDRESS,
): Promise<ProgramDerivedAddress> {
  return getProgramDerivedAddress({
    programAddress,
    seeds: [utf8.encode(SEED.memberRound), addr.encode(round), addr.encode(member)],
  });
}

/**
 * Associated token account: [owner, token_program, mint] under the ATA program.
 * Works for off-curve owners (PDAs) as well; this is what spl-token's
 * `allowOwnerOffCurve = true` permits. Kit derives without an on-curve check.
 */
export async function deriveAta(
  owner: Address,
  mint: Address,
  tokenProgram: Address = TOKEN_PROGRAM_ADDRESS,
): Promise<ProgramDerivedAddress> {
  return getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    seeds: [addr.encode(owner), addr.encode(tokenProgram), addr.encode(mint)],
  });
}

/**
 * The round vault: ATA(round PDA, cluster.mint, cluster.token_program).
 * Its owner is the Round PDA, which is off the curve (allowOwnerOffCurve).
 */
export async function deriveVaultAddress(
  round: Address,
  mint: Address,
  tokenProgram: Address = TOKEN_PROGRAM_ADDRESS,
): Promise<Address> {
  const [vault] = await deriveAta(round, mint, tokenProgram);
  return vault;
}
