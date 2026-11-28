// POST /api/operator/add-member   (header x-cluster-token, issued by /api/sandbox/cluster)
//   { cluster, admin, opsKey, payoutOwner?, name, vat } → { transaction, member }
//
// add_member needs the operator, the member's admin and the payer (plan section 6b):
// the server builds the transaction and signs it as operator; the browser adds the
// admin signature and posts it to /api/relay, where the relayer signs last.
// payout_owner defaults to admin (trading key and payout key stay separate).

import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import { deriveMemberPda, fetchMaybeCluster, fetchMembers, getAddMemberInstruction } from "@unknot/client";
import { normalizeVat, vatHash } from "@unknot/ubl";
import { addr, BadRequest, errorResponse, json, limited, readJson, str } from "../../_lib/http.ts";
import { requireClusterToken } from "../../_lib/cluster-token.ts";
import { MAX_SANDBOX_MEMBERS, requireRelayerFloor } from "../../_lib/sandbox-limits.ts";
import { serverRpc, serverSigner } from "../../_lib/server-env.ts";

export const runtime = "nodejs";
export const maxDuration = 60; // seconds; sends and confirms transactions (fits the Vercel Hobby limit)
export const dynamic = "force-dynamic";

const NAME_BYTES = 32;
const VAT_BYTES = 16;

/** UTF-8, zero-padded to `size` bytes; longer input is refused rather than cut mid-character. */
function padded(text: string, size: number, what: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length === 0 || bytes.length > size) throw new BadRequest(`${what} must be 1–${size} bytes of UTF-8`);
  const out = new Uint8Array(size);
  out.set(bytes);
  return out;
}

export async function POST(req: Request): Promise<Response> {
  const blocked = limited(req, "add-member", 20);
  if (blocked) return blocked;
  try {
    const body = await readJson(req);
    const cluster = addr(body, "cluster");
    requireClusterToken(req, cluster);
    const admin = addr(body, "admin");
    const opsKey = addr(body, "opsKey");
    const payoutOwner = body.payoutOwner === undefined ? admin : addr(body, "payoutOwner");
    const name = padded(str(body, "name", 64).trim(), NAME_BYTES, "name");
    let vatText: string;
    try {
      vatText = normalizeVat(str(body, "vat", 64));
    } catch {
      throw new BadRequest("vat is empty after normalization");
    }
    const vat = padded(vatText, VAT_BYTES, "normalized VAT number");
    const hash = vatHash(vatText);

    const [rpc, operator, relayer] = await Promise.all([serverRpc(), serverSigner("operator"), serverSigner("relayer")]);
    const account = await fetchMaybeCluster(rpc, cluster);
    if (!account.exists) throw new BadRequest("cluster does not exist");
    if (account.data.operator !== operator.address) throw new BadRequest("cluster is not run by the sandbox operator");
    await requireRelayerFloor(async () => (await rpc.getBalance(relayer.address, { commitment: "confirmed" }).send()).value);

    const [member] = await deriveMemberPda(cluster, hash);
    // A sandbox cluster is the demo's five companies (security review 2, M-4: member rent is never paid back).
    const members = await fetchMembers(rpc, cluster);
    if (members.length >= MAX_SANDBOX_MEMBERS && !members.some((m) => m.address === member)) {
      throw new BadRequest(`a sandbox cluster has at most ${MAX_SANDBOX_MEMBERS} members`);
    }
    const ix = getAddMemberInstruction({
      operator,
      admin: createNoopSigner(admin),
      payer: createNoopSigner(relayer.address),
      cluster,
      member,
      vatHash: hash,
      name,
      vat,
      opsKey,
      payoutOwner,
    });
    const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(relayer.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions([ix], m),
    );
    // Operator only; admin signs in the browser, the relayer signs last in /api/relay.
    const tx = await partiallySignTransaction([operator.keyPair], compileTransaction(message));
    return json({
      transaction: getBase64EncodedWireTransaction(tx),
      member,
      lastValidBlockHeight: blockhash.lastValidBlockHeight,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
