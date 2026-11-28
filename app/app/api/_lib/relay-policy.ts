// Relayer policy (docs/IMPLEMENTATION_PLAN.md section 6a). Server only.
//
// The browser sends a transaction that every member key has already signed, with
// the relayer as fee payer and its signature slot empty. The relayer checks the
// message, simulates it, checks what the simulation did with the relayer's
// lamports and in which inner instructions the relayer appeared, then signs
// last and sends. Same semantics as Kora's `allowed_programs`,
// `max_allowed_lamports` and `create_account_only_via` (~/unknot-refs/kora:
// kora.toml, crates/lib/src/plugin/plugin_create_account_only_via.rs), without
// running Kora.
//
// Rules:
// - Top-level programs: unknot and ComputeBudget only (plan 6a-2). Compute
//   unit limit <= 200,000, compute unit price <= MAX_COMPUTE_UNIT_PRICE.
// - The relayer key (fee payer, index 0) may appear in a top-level instruction
//   only as the `payer` account of an unknot instruction (named in the IDL).
//   Never in a Token / Token-2022 instruction, never as any other account,
//   never as a remaining account.
// - Inner instructions: the relayer may only fund a System CreateAccount /
//   CreateAccountAllowPrefund called by unknot or the ATA program, a System
//   Transfer called by the ATA program (prefunded ATA address), or be the
//   funding account of an ATA Create called by unknot.
// - At most `maxLamports` (0.01 SOL) leaves the relayer per transaction,
//   counting the fee on top of the simulated balance change.
// - A failing simulation is rejected, except for the attack panel (rule 6a-5):
//   with `attack: true`, a transaction whose simulation fails with one of
//   unknot's own errors (or System error 0 inside create_invoice, the
//   duplicate invoice number) is sent with skipPreflight, so the failure is
//   recorded on chain. `attackFailure` decides that. Such a transaction may
//   hold only ComputeBudget plus one unknot instruction, never init_cluster,
//   open_round or settle_round, and must fail at that instruction
//   (`checkAttackShape`): its effects are not checked, and the error may not
//   recur on chain.
// - init_cluster, open_round and settle_round are never relayed, in any mode,
//   and are refused before simulation (plan 6a-7): the server builds and sends
//   them from its own routes, signed by its own keys.

import {
  getBase58Encoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Address,
  type LegacyCompiledTransactionMessage,
  type Transaction,
  type V0CompiledTransactionMessage,
} from "@solana/kit";

export const SYSTEM_PROGRAM = "11111111111111111111111111111111" as Address;
export const COMPUTE_BUDGET_PROGRAM = "ComputeBudget111111111111111111111111111111" as Address;
export const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" as Address;
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address;
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" as Address;
const TOKEN_PROGRAMS = new Set<Address>([TOKEN_PROGRAM, TOKEN_2022_PROGRAM]);

/**
 * Instructions the server builds, signs and sends itself (plan 6a-7). The
 * relay refuses them in every mode, before simulation. In attack mode they
 * would also be the easiest to flip: with a short window (min_window_s = 1),
 * their time-dependent errors can turn into an on-chain success.
 */
export const SERVER_INSTRUCTIONS: ReadonlySet<string> = new Set(["InitCluster", "OpenRound", "SettleRound"]);

/** 0.01 SOL. */
export const MAX_RELAYER_LAMPORTS_PER_TX = 10_000_000n;
export const MAX_COMPUTE_UNIT_LIMIT = 200_000;
/** Priority fee cap in micro-lamports per CU (20,000 lamports at the 200k CU limit). */
export const MAX_COMPUTE_UNIT_PRICE = 100_000n;
const LAMPORTS_PER_SIGNATURE = 5_000n;
const DEFAULT_CU_PER_INSTRUCTION = 200_000n;
const MAX_CU_PER_TRANSACTION = 1_400_000n;
const MAX_TRANSACTION_BYTES = 1_232;

// System Program instruction tags (u32 LE).
const SYS_CREATE_ACCOUNT = 0;
const SYS_TRANSFER = 2;
const SYS_CREATE_ACCOUNT_ALLOW_PREFUND = 13;
// Associated Token Program: empty data or 0 = Create, 1 = CreateIdempotent.
const ATA_CREATE = 0;
const ATA_CREATE_IDEMPOTENT = 1;
// ComputeBudget tags.
const CB_REQUEST_HEAP_FRAME = 1;
const CB_SET_COMPUTE_UNIT_LIMIT = 2;
const CB_SET_COMPUTE_UNIT_PRICE = 3;
const CB_SET_LOADED_ACCOUNTS_DATA_SIZE_LIMIT = 4;

export type RelayErrorCode =
  | "MALFORMED_TRANSACTION"
  | "UNSUPPORTED_VERSION"
  | "LOOKUP_TABLES_NOT_ALLOWED"
  | "FEE_PAYER_NOT_RELAYER"
  | "MISSING_SIGNATURE"
  | "PROGRAM_NOT_ALLOWED"
  | "UNKNOWN_INSTRUCTION"
  | "SERVER_INSTRUCTION"
  | "FEE_PAYER_IN_TOKEN_INSTRUCTION"
  | "FEE_PAYER_NOT_ALLOWED_HERE"
  | "COMPUTE_BUDGET_NOT_ALLOWED"
  | "SIMULATION_FAILED"
  | "ATTACK_NOT_RECORDABLE"
  | "LAMPORT_LIMIT_EXCEEDED"
  | "RELAYER_LOW_BALANCE"
  | "RATE_LIMITED"
  | "SEND_FAILED"
  | "CLUSTER_TOKEN_INVALID"
  | "SANDBOX_LIMIT"
  | "NOT_CONFIGURED";

export class RelayRejection extends Error {
  readonly code: RelayErrorCode;
  readonly status: number;
  readonly details?: unknown;
  constructor(code: RelayErrorCode, message: string, status = 422, details?: unknown) {
    super(message);
    this.name = "RelayRejection";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface RelayPolicy {
  relayer: Address;
  unknotProgram: Address;
  /**
   * Account names of an unknot instruction, in IDL order, or null when the
   * discriminator is unknown. Backed by the Codama client (IDL-driven).
   */
  unknotAccountNames: (data: Uint8Array) => readonly string[] | null;
  /**
   * Instruction name ("CreateInvoice", …) or null. Needed to refuse the server's
   * own instructions (SERVER_INSTRUCTIONS) and for the attack rule.
   */
  unknotInstructionName: (data: Uint8Array) => string | null;
  /** Name of an unknot custom error code or null; needed for the attack rule only. */
  unknotErrorName?: (code: number) => string | null;
  maxLamports?: bigint;
  maxComputeUnitLimit?: number;
}

export interface DecodedTransaction {
  transaction: Transaction;
  /** v1 messages are refused at decode time (plan: v0, no lookup tables). */
  message: LegacyCompiledTransactionMessage | V0CompiledTransactionMessage;
  wireBase64: string;
}

/** One CPI from the simulation (`innerInstructions`, base64 transaction encoding). */
export interface SimulatedInnerInstruction {
  programIdIndex: number;
  accounts: readonly number[];
  /** base58 */
  data: string;
  stackHeight: number | null;
}

export interface SimulationOutcome {
  err: unknown;
  logs: readonly string[] | null;
  innerInstructions: readonly { index: number; instructions: readonly SimulatedInnerInstruction[] }[] | null;
  /** Relayer balance after the simulated transaction. */
  relayerLamportsAfter: bigint;
}

export interface StaticCheckResult {
  /** Signature fee + priority fee the relayer pays for this transaction. */
  fee: bigint;
  accountKeys: readonly Address[];
}

const base64 = getBase64Encoder();
const base58 = getBase58Encoder();

function bytesOf(data: unknown): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array((data as ArrayLike<number> | undefined) ?? []);
}

function u32le(data: Uint8Array, offset = 0): number | null {
  if (data.length < offset + 4) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, true);
}

function u64le(data: Uint8Array, offset = 0): bigint | null {
  if (data.length < offset + 8) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true);
}

/** Decodes a base64 wire transaction. Throws RelayRejection on anything malformed. */
export function decodeTransaction(wireBase64: string): DecodedTransaction {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(base64.encode(wireBase64));
  } catch {
    throw new RelayRejection("MALFORMED_TRANSACTION", "transaction is not valid base64", 400);
  }
  if (bytes.length === 0 || bytes.length > MAX_TRANSACTION_BYTES) {
    throw new RelayRejection("MALFORMED_TRANSACTION", `transaction size ${bytes.length} is out of range`, 400);
  }
  try {
    const transaction = getTransactionDecoder().decode(bytes);
    const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
    if (message.version !== 0 && message.version !== "legacy") {
      throw new RelayRejection("UNSUPPORTED_VERSION", `transaction version ${String(message.version)} is not accepted`, 400);
    }
    return { transaction, message, wireBase64 };
  } catch (e) {
    if (e instanceof RelayRejection) throw e;
    throw new RelayRejection(
      "MALFORMED_TRANSACTION",
      `transaction could not be decoded: ${e instanceof Error ? e.message : String(e)}`,
      400,
    );
  }
}

function checkFeePayerPosition(
  programAddress: Address,
  data: Uint8Array,
  accountIndices: readonly number[],
  policy: RelayPolicy,
  where: string,
): void {
  const positions = accountIndices.flatMap((idx, pos) => (idx === 0 ? [pos] : []));
  if (positions.length === 0) return;

  if (TOKEN_PROGRAMS.has(programAddress)) {
    throw new RelayRejection(
      "FEE_PAYER_IN_TOKEN_INSTRUCTION",
      `${where}: the relayer must not appear in a token program instruction`,
    );
  }
  if (programAddress === policy.unknotProgram) {
    const names = policy.unknotAccountNames(data);
    if (!names) throw new RelayRejection("UNKNOWN_INSTRUCTION", `${where}: unknown unknot instruction`);
    for (const pos of positions) {
      const name = pos < names.length ? names[pos] : "remaining account";
      if (name !== "payer") {
        throw new RelayRejection(
          "FEE_PAYER_NOT_ALLOWED_HERE",
          `${where}: the relayer may only be the "payer" account, found as "${name}" (position ${pos})`,
        );
      }
    }
    return;
  }
  throw new RelayRejection(
    "FEE_PAYER_NOT_ALLOWED_HERE",
    `${where}: the relayer must not appear in a ${programAddress} instruction`,
  );
}

/**
 * Checks everything that can be checked without the network. Returns the fee
 * the relayer will pay for this transaction.
 */
export function checkTransactionStatic(decoded: DecodedTransaction, policy: RelayPolicy): StaticCheckResult {
  const { message, transaction } = decoded;
  if ("addressTableLookups" in message && message.addressTableLookups && message.addressTableLookups.length > 0) {
    throw new RelayRejection("LOOKUP_TABLES_NOT_ALLOWED", "address lookup tables are not accepted", 400);
  }
  const keys = message.staticAccounts;
  if (keys[0] !== policy.relayer) {
    throw new RelayRejection("FEE_PAYER_NOT_RELAYER", "the fee payer (first account) must be the relayer", 400);
  }
  if (keys.slice(1).includes(policy.relayer)) {
    throw new RelayRejection("MALFORMED_TRANSACTION", "the relayer appears twice in the account list", 400);
  }

  // Every signer except the relayer must have signed already: the relayer signs last.
  for (const [signer, signature] of Object.entries(transaction.signatures)) {
    if (signer !== policy.relayer && !signature) {
      throw new RelayRejection("MISSING_SIGNATURE", `signature of ${signer} is missing; the relayer signs last`, 400);
    }
  }

  const maxCu = policy.maxComputeUnitLimit ?? MAX_COMPUTE_UNIT_LIMIT;
  let cuLimit: bigint | null = null;
  let cuPrice = 0n;
  let nonBudgetInstructions = 0n;

  message.instructions.forEach((ix, i) => {
    const program = keys[ix.programAddressIndex];
    const data = bytesOf(ix.data);
    const accounts = ix.accountIndices ?? [];
    const where = `instruction ${i}`;
    if (!program) throw new RelayRejection("MALFORMED_TRANSACTION", `${where}: program index out of range`, 400);
    if (accounts.some((a) => a >= keys.length)) {
      throw new RelayRejection("MALFORMED_TRANSACTION", `${where}: account index out of range`, 400);
    }

    // Token rule first so its reason is reported even though token programs are not allowed at top level.
    checkFeePayerPosition(program, data, accounts, policy, where);

    if (program === COMPUTE_BUDGET_PROGRAM) {
      const tag = data[0];
      if (tag === CB_SET_COMPUTE_UNIT_LIMIT) {
        const units = u32le(data, 1);
        if (units === null || units > maxCu) {
          throw new RelayRejection("COMPUTE_BUDGET_NOT_ALLOWED", `${where}: compute unit limit above ${maxCu}`);
        }
        cuLimit = BigInt(units);
      } else if (tag === CB_SET_COMPUTE_UNIT_PRICE) {
        const price = u64le(data, 1);
        if (price === null) throw new RelayRejection("MALFORMED_TRANSACTION", `${where}: bad compute unit price`, 400);
        if (price > MAX_COMPUTE_UNIT_PRICE) {
          throw new RelayRejection("COMPUTE_BUDGET_NOT_ALLOWED", `${where}: compute unit price above ${MAX_COMPUTE_UNIT_PRICE}`);
        }
        cuPrice = price;
      } else if (tag !== CB_REQUEST_HEAP_FRAME && tag !== CB_SET_LOADED_ACCOUNTS_DATA_SIZE_LIMIT) {
        throw new RelayRejection("COMPUTE_BUDGET_NOT_ALLOWED", `${where}: compute budget instruction ${tag} not accepted`);
      }
      return;
    }
    nonBudgetInstructions += 1n;
    if (program !== policy.unknotProgram) {
      throw new RelayRejection("PROGRAM_NOT_ALLOWED", `${where}: program ${program} is not on the allowlist`);
    }
    if (program === policy.unknotProgram && !policy.unknotAccountNames(data)) {
      throw new RelayRejection("UNKNOWN_INSTRUCTION", `${where}: unknown unknot instruction`);
    }
    const name = policy.unknotInstructionName(data);
    if (name === null) {
      throw new RelayRejection("UNKNOWN_INSTRUCTION", `${where}: unknown unknot instruction`);
    }
    if (SERVER_INSTRUCTIONS.has(name)) {
      throw new RelayRejection(
        "SERVER_INSTRUCTION",
        `${where}: ${name} is sent by the server from its own route (plan 6a-7) and is never relayed`,
      );
    }
  });

  const effectiveLimit =
    cuLimit ??
    (nonBudgetInstructions * DEFAULT_CU_PER_INSTRUCTION > MAX_CU_PER_TRANSACTION
      ? MAX_CU_PER_TRANSACTION
      : nonBudgetInstructions * DEFAULT_CU_PER_INSTRUCTION);
  const priorityFee = (cuPrice * effectiveLimit + 999_999n) / 1_000_000n;
  const fee = BigInt(message.header.numSignerAccounts) * LAMPORTS_PER_SIGNATURE + priorityFee;
  const maxLamports = policy.maxLamports ?? MAX_RELAYER_LAMPORTS_PER_TX;
  if (fee > maxLamports) {
    throw new RelayRejection("LAMPORT_LIMIT_EXCEEDED", `fee ${fee} lamports is above the per-transaction limit`);
  }
  return { fee, accountKeys: keys };
}

/** Checks the simulation: no error, relayer only in allowed inner instructions, lamport limit. */
export function checkSimulation(
  decoded: DecodedTransaction,
  staticResult: StaticCheckResult,
  relayerLamportsBefore: bigint,
  sim: SimulationOutcome,
  policy: RelayPolicy,
): { relayerSpend: bigint } {
  if (sim.err) {
    throw new RelayRejection("SIMULATION_FAILED", "simulation failed", 422, { err: sim.err, logs: sim.logs });
  }

  const keys = staticResult.accountKeys;
  const topLevel = decoded.message.instructions;
  for (const group of sim.innerInstructions ?? []) {
    const parent = topLevel[group.index];
    const parentProgram = parent ? keys[parent.programAddressIndex] : undefined;
    if (!parentProgram) {
      throw new RelayRejection("MALFORMED_TRANSACTION", "simulation refers to an unknown top-level instruction", 502);
    }
    // callers[h] = program of the latest instruction at stack height h (top level = 1).
    const callers: (Address | undefined)[] = [undefined, parentProgram];
    group.instructions.forEach((ix, j) => {
      const program = keys[ix.programIdIndex];
      const height = ix.stackHeight;
      const caller = height !== null && height >= 2 ? callers[height - 1] : undefined;
      if (program && height !== null) {
        callers[height] = program;
        callers.length = height + 1;
      }
      const positions = ix.accounts.flatMap((idx, pos) => (idx === 0 ? [pos] : []));
      if (positions.length === 0) return;
      const where = `inner instruction ${j} of instruction ${group.index}`;
      if (!program) throw new RelayRejection("FEE_PAYER_NOT_ALLOWED_HERE", `${where}: unknown program`);
      if (TOKEN_PROGRAMS.has(program)) {
        throw new RelayRejection(
          "FEE_PAYER_IN_TOKEN_INSTRUCTION",
          `${where}: the relayer must not appear in a token program instruction`,
        );
      }
      const data = new Uint8Array(base58.encode(ix.data));
      const single = positions.length === 1 ? positions[0] : -1;
      if (program === SYSTEM_PROGRAM) {
        const tag = u32le(data);
        const fromUnknotOrAta = caller === policy.unknotProgram || caller === ATA_PROGRAM;
        if (tag === SYS_CREATE_ACCOUNT && single === 0 && fromUnknotOrAta) return;
        if (tag === SYS_CREATE_ACCOUNT_ALLOW_PREFUND && single === 1 && fromUnknotOrAta) return;
        if (tag === SYS_TRANSFER && single === 0 && caller === ATA_PROGRAM) return;
      } else if (program === ATA_PROGRAM) {
        const tag = data.length === 0 ? ATA_CREATE : data[0];
        if ((tag === ATA_CREATE || tag === ATA_CREATE_IDEMPOTENT) && single === 0 && caller === policy.unknotProgram) {
          return;
        }
      }
      throw new RelayRejection(
        "FEE_PAYER_NOT_ALLOWED_HERE",
        `${where}: the relayer may only fund account creation by unknot or the ATA program (program ${program}, caller ${caller ?? "unknown"})`,
      );
    });
  }

  const balanceChange = relayerLamportsBefore - sim.relayerLamportsAfter;
  const spent = (balanceChange > 0n ? balanceChange : 0n) + staticResult.fee;
  const maxLamports = policy.maxLamports ?? MAX_RELAYER_LAMPORTS_PER_TX;
  if (spent > maxLamports) {
    throw new RelayRejection(
      "LAMPORT_LIMIT_EXCEEDED",
      `the relayer would spend ${spent} lamports; the limit is ${maxLamports}`,
    );
  }
  return { relayerSpend: spent };
}


/**
 * Attack mode (rule 6a-5), checked before simulation. A recorded failure is
 * signed without checking its effects, and an unknot error that depends on
 * time or state can turn into a success on chain (security review 1, M-1).
 * Besides ComputeBudget, a transaction may then carry exactly one
 * instruction: an unknot instruction that is not a server template. A flip
 * can then do at most what that one relayable instruction does, which stays
 * within the per-transaction cap. Returns the index of that instruction; the
 * simulation must fail exactly there (`attackFailure`).
 */
export function checkAttackShape(decoded: DecodedTransaction, policy: RelayPolicy): number {
  const keys = decoded.message.staticAccounts;
  const candidates = decoded.message.instructions.flatMap((ix, i) =>
    keys[ix.programAddressIndex] === COMPUTE_BUDGET_PROGRAM ? [] : [i],
  );
  if (candidates.length !== 1) {
    throw new RelayRejection(
      "ATTACK_NOT_RECORDABLE",
      `attack mode accepts exactly one instruction besides ComputeBudget, found ${candidates.length}`,
    );
  }
  const index = candidates[0]!;
  const ix = decoded.message.instructions[index]!;
  const name = keys[ix.programAddressIndex] === policy.unknotProgram
    ? policy.unknotInstructionName(bytesOf(ix.data))
    : null;
  if (name === null) {
    throw new RelayRejection("ATTACK_NOT_RECORDABLE", `instruction ${index}: attack mode needs a known unknot instruction`);
  }
  if (SERVER_INSTRUCTIONS.has(name)) {
    throw new RelayRejection(
      "ATTACK_NOT_RECORDABLE",
      `instruction ${index}: ${name} is a server template (plan 6a-7) and is never relayed in attack mode`,
    );
  }
  return index;
}

/**
 * Rate-limit scopes of a transaction (plan 6a-6, per cluster): the `cluster`
 * account of each unknot instruction. accept_invoice and set_ops_key name no
 * cluster; they are scoped by their Member account (`debtor` / `member`), which
 * is itself a PDA of one cluster.
 */
export function relayScopes(decoded: DecodedTransaction, policy: RelayPolicy): string[] {
  const keys = decoded.message.staticAccounts;
  const scopes = new Set<string>();
  for (const ix of decoded.message.instructions) {
    if (keys[ix.programAddressIndex] !== policy.unknotProgram) continue;
    const names = policy.unknotAccountNames(bytesOf(ix.data)) ?? [];
    const accounts = ix.accountIndices ?? [];
    for (const [scope, name] of [["cluster", "cluster"], ["member", "member"], ["member", "debtor"]] as const) {
      const pos = names.indexOf(name);
      const account = pos >= 0 && pos < accounts.length ? keys[accounts[pos]!] : undefined;
      if (account) {
        scopes.add(`${scope}:${account}`);
        break;
      }
    }
  }
  return [...scopes];
}

/** Clusters named by the create_invoice instructions of a transaction, with how many invoices each would get. */
export function createInvoiceClusters(decoded: DecodedTransaction, policy: RelayPolicy): Map<string, number> {
  const keys = decoded.message.staticAccounts;
  const out = new Map<string, number>();
  for (const ix of decoded.message.instructions) {
    if (keys[ix.programAddressIndex] !== policy.unknotProgram) continue;
    const data = bytesOf(ix.data);
    if (policy.unknotInstructionName(data) !== "CreateInvoice") continue;
    const pos = (policy.unknotAccountNames(data) ?? []).indexOf("cluster");
    const accounts = ix.accountIndices ?? [];
    const cluster = pos >= 0 && pos < accounts.length ? keys[accounts[pos]!] : undefined;
    if (cluster) out.set(cluster, (out.get(cluster) ?? 0) + 1);
  }
  return out;
}

export interface AttackFailure {
  /** Index of the failing top-level instruction. */
  instruction: number;
  code: number;
  /** unknot error name, or "DuplicateInvoice" for System error 0 in create_invoice. */
  name: string;
}

/**
 * Rule 6a-5: the simulation error, if it may be recorded on chain for the attack
 * panel. Only InstructionError(i, Custom(code)) of a top-level unknot
 * instruction counts, with an unknot error code, or code 0 (System "already in
 * use") when instruction i is create_invoice. Anything else returns null.
 */
export function attackFailure(decoded: DecodedTransaction, err: unknown, policy: RelayPolicy): AttackFailure | null {
  if (typeof err !== "object" || err === null || !("InstructionError" in err)) return null;
  const ie = (err as { InstructionError: unknown }).InstructionError;
  if (!Array.isArray(ie) || ie.length !== 2) return null;
  const [index, detail] = ie as [unknown, unknown];
  if (typeof detail !== "object" || detail === null || !("Custom" in detail)) return null;
  const rawCode = (detail as { Custom: unknown }).Custom;
  if ((typeof index !== "number" && typeof index !== "bigint") || (typeof rawCode !== "number" && typeof rawCode !== "bigint")) {
    return null;
  }
  const instruction = Number(index);
  const code = Number(rawCode);
  const ix = decoded.message.instructions[instruction];
  if (!ix || decoded.message.staticAccounts[ix.programAddressIndex] !== policy.unknotProgram) return null;
  const name = policy.unknotErrorName?.(code) ?? null;
  if (name) return { instruction, code, name };
  if (code === 0 && policy.unknotInstructionName(bytesOf(ix.data)) === "CreateInvoice") {
    return { instruction, code, name: "DuplicateInvoice" };
  }
  return null;
}
