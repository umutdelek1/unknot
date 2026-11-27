// "Create new cluster" (plan 6b): the server creates the cluster as operator and
// prepares one add_member transaction per member. add_member needs two
// signatures besides the fee payer: the operator's (the server signs here) and
// the member admin's (the browser signs). The relayer is fee payer and `payer`
// but does not sign here: the browser sends each transaction to /api/relay,
// which checks it and signs last. Server only.

import {
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  appendTransactionMessageInstructions,
  getBase64EncodedWireTransaction,
  isAddress,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type KeyPairSigner,
  type Signature,
} from "@solana/kit";
import {
  deriveClusterPda,
  deriveMemberPda,
  getAddMemberInstruction,
  getInitClusterInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@unknot/client";
import { normalizeVat, toHex, vatHash as computeVatHash } from "@unknot/ubl";
import { ApiError } from "./http.ts";
import { ELIGIBILITY_DELAY_S, MIN_WINDOW_S, SANDBOX_MEMBER_COUNT } from "./sandbox-config.ts";
import { sendServerTransaction, type ServerRpc } from "./server-tx.ts";

const SYSTEM_PROGRAM = "11111111111111111111111111111111" as Address;
const NAME_BYTES = 32;
const VAT_BYTES = 16;
const utf8 = new TextEncoder();

export interface SandboxMemberRequest {
  /** Display name, at most 32 UTF-8 bytes. */
  name: string;
  /** Normalized VAT number (normalizeVat), at most 16 ASCII characters. */
  vat: string;
  /** sha256(vat), hex. */
  vatHash: string;
  admin: Address;
  ops: Address;
}

function bad(message: string): ApiError {
  return new ApiError("BAD_REQUEST", message, 400);
}

function padded(bytes: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size);
  out.set(bytes);
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
}

/**
 * Validates POST /api/sandbox/cluster: exactly five members with distinct
 * VAT numbers and ten distinct browser keys, none of them a server key.
 */
export function parseSandboxClusterRequest(body: Record<string, unknown>, serverKeys: readonly Address[]): SandboxMemberRequest[] {
  const members = body.members;
  if (!Array.isArray(members) || members.length !== SANDBOX_MEMBER_COUNT) {
    throw bad(`members must be an array of ${SANDBOX_MEMBER_COUNT}`);
  }
  const out = members.map((raw, i): SandboxMemberRequest => {
    if (typeof raw !== "object" || raw === null) throw bad(`members[${i}] must be an object`);
    const m = raw as Record<string, unknown>;
    const { name, vat, vatHash, admin, ops } = m;
    if (typeof name !== "string" || name.trim() === "" || utf8.encode(name).length > NAME_BYTES || /[\u0000-\u001f]/.test(name)) {
      throw bad(`members[${i}].name must be 1-${NAME_BYTES} UTF-8 bytes without control characters`);
    }
    if (typeof vat !== "string" || vat.length > VAT_BYTES || !/^[A-Z0-9]+$/.test(vat) || normalizeVat(vat) !== vat) {
      throw bad(`members[${i}].vat must be a normalized VAT number of at most ${VAT_BYTES} characters`);
    }
    if (typeof vatHash !== "string" || vatHash !== toHex(computeVatHash(vat))) {
      throw bad(`members[${i}].vatHash must be sha256 of the normalized VAT number, hex`);
    }
    if (typeof admin !== "string" || !isAddress(admin) || typeof ops !== "string" || !isAddress(ops)) {
      throw bad(`members[${i}].admin and .ops must be addresses`);
    }
    return { name, vat, vatHash, admin, ops };
  });
  const keys = out.flatMap((m) => [m.admin, m.ops]);
  if (new Set(keys).size !== keys.length) throw bad("every admin and ops key must be distinct");
  if (keys.some((k) => serverKeys.includes(k))) throw bad("a member key must not be a server key");
  if (new Set(out.map((m) => m.vat)).size !== out.length) throw bad("VAT numbers must be distinct");
  return out;
}

export interface SandboxClusterDeps {
  rpc: ServerRpc;
  operator: KeyPairSigner;
  relayer: KeyPairSigner;
  mint: Address;
  /** Random by default; tests pass one. */
  clusterId?: bigint;
}

export interface PreparedAddMember {
  member: Address;
  vatHash: string;
  admin: Address;
  /** base64 wire transaction: operator signed; the admin, then the relayer still sign. */
  transaction: string;
}

export interface SandboxClusterResult {
  cluster: Address;
  clusterId: bigint;
  initSignature: Signature;
  members: PreparedAddMember[];
}

function randomClusterId(): bigint {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return new DataView(b.buffer).getBigUint64(0, true);
}

export async function createSandboxCluster(
  members: readonly SandboxMemberRequest[],
  deps: SandboxClusterDeps,
): Promise<SandboxClusterResult> {
  const { rpc, operator, relayer, mint } = deps;
  const clusterId = deps.clusterId ?? randomClusterId();
  const [cluster] = await deriveClusterPda(operator.address, clusterId);

  const initSignature = await sendServerTransaction(rpc, relayer, [
    getInitClusterInstruction({
      operator,
      payer: relayer,
      cluster,
      mint,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      systemProgram: SYSTEM_PROGRAM,
      clusterId,
      eligibilityDelayS: ELIGIBILITY_DELAY_S,
      minWindowS: MIN_WINDOW_S,
    }),
  ]);

  // One blockhash for all five: the browser signs and relays them right away.
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const relayerSlot = createNoopSigner(relayer.address);
  const prepared = await Promise.all(
    members.map(async (m): Promise<PreparedAddMember> => {
      const vatHash = hexToBytes(m.vatHash);
      const [member] = await deriveMemberPda(cluster, vatHash);
      const ix = getAddMemberInstruction({
        operator,
        admin: createNoopSigner(m.admin),
        payer: relayerSlot,
        cluster,
        member,
        systemProgram: SYSTEM_PROGRAM,
        vatHash,
        name: padded(utf8.encode(m.name), NAME_BYTES),
        vat: padded(utf8.encode(m.vat), VAT_BYTES),
        opsKey: m.ops,
        // payout_owner = admin: trading (ops) and payout (admin) stay separate (plan 6b).
        payoutOwner: m.admin,
      });
      const message = pipe(
        createTransactionMessage({ version: 0 }),
        (tx) => setTransactionMessageFeePayer(relayer.address, tx),
        (tx) => setTransactionMessageLifetimeUsingBlockhash(blockhash, tx),
        (tx) => appendTransactionMessageInstructions([ix], tx),
      );
      const signed = await partiallySignTransaction([operator.keyPair], compileTransaction(message));
      return { member, vatHash: m.vatHash, admin: m.admin, transaction: getBase64EncodedWireTransaction(signed) };
    }),
  );
  return { cluster, clusterId, initSignature, members: prepared };
}
