// add_member signing flow (plan 6b steps 1-3): the server sends init_cluster
// and returns add_member transactions signed by the operator only; the browser
// adds the admin signature; the relayer checks and signs last.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateKeyPairSigner,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  verifySignature,
  type Address,
  type KeyPairSigner,
  type SignatureBytes,
} from "@solana/kit";
import {
  addSignatures,
  deriveClusterPda,
  deriveMemberPda,
  getAddMemberInstructionDataDecoder,
  getInitClusterInstructionDataDecoder,
  loadOrCreateSandbox,
  sandboxSigners,
  SANDBOX_ROLES,
  unknotInstructionName,
} from "@unknot/client";
import { toHex, vatHash } from "@unknot/ubl";
import { clientRelayPolicy } from "../app/api/_lib/relay-config.ts";
import { relayTransaction } from "../app/api/_lib/relay.ts";
import { RelayRejection } from "../app/api/_lib/relay-policy.ts";
import { ApiError } from "../app/api/_lib/http.ts";
import {
  createSandboxCluster,
  parseSandboxClusterRequest,
  type SandboxMemberRequest,
} from "../app/api/_lib/sandbox-cluster.ts";
import type { ServerRpc } from "../app/api/_lib/server-tx.ts";
import { fakeRpc } from "./helpers.ts";

const VATS = ["BE0100000001", "BE0100111112", "BE0100222223", "BE0100333334", "BE0100444445"];

async function requestBody(signers?: Record<string, { admin: KeyPairSigner; ops: KeyPairSigner }>) {
  const s = signers ?? (await sandboxSigners(loadOrCreateSandbox(null)));
  return {
    members: SANDBOX_ROLES.map((role, i) => ({
      name: `Fictional ${role} BV`,
      vat: VATS[i]!,
      vatHash: toHex(vatHash(VATS[i]!)),
      admin: s[role]!.admin.address,
      ops: s[role]!.ops.address,
    })),
  };
}

function expectBad(fn: () => unknown, message: RegExp) {
  assert.throws(fn, (e: unknown) => e instanceof ApiError && e.code === "BAD_REQUEST" && message.test(e.message));
}

test("request validation: five members, normalized VAT with matching hash, distinct non-server keys", async () => {
  const body = await requestBody();
  const server = await generateKeyPairSigner();
  assert.equal(parseSandboxClusterRequest(body, [server.address]).length, 5);

  const m = (patch: Partial<SandboxMemberRequest>, i = 0) => ({
    members: body.members.map((x, j) => (j === i ? { ...x, ...patch } : x)),
  });
  expectBad(() => parseSandboxClusterRequest({ members: body.members.slice(0, 4) }, []), /array of 5/);
  expectBad(() => parseSandboxClusterRequest(m({ vatHash: "00".repeat(32) }), []), /vatHash/);
  expectBad(() => parseSandboxClusterRequest(m({ vat: "BE 0100.000.001" }), []), /normalized/);
  expectBad(() => parseSandboxClusterRequest(m({ vat: "BE01000000010000X" }), []), /normalized/);
  expectBad(() => parseSandboxClusterRequest(m({ name: "é".repeat(17) }), []), /UTF-8 bytes/); // 34 bytes
  expectBad(() => parseSandboxClusterRequest(m({ name: "" }), []), /name/);
  expectBad(() => parseSandboxClusterRequest(m({ ops: body.members[0]!.admin }), []), /distinct/);
  expectBad(() => parseSandboxClusterRequest(m({ admin: "not-an-address" as Address }), []), /addresses/);
  expectBad(() => parseSandboxClusterRequest(m({ ops: server.address }, 2), [server.address]), /server key/);
  expectBad(
    () => parseSandboxClusterRequest(m({ vat: VATS[1]!, vatHash: toHex(vatHash(VATS[1]!)) }), []),
    /VAT numbers must be distinct/,
  );
});

/** A kit-shaped RPC: every send is recorded, statuses confirm at once. */
function fakeKitRpc() {
  const sent: string[] = [];
  const call = <T>(value: T) => ({ send: async () => value });
  const rpc = {
    getLatestBlockhash: () => call({ value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 100n } }),
    simulateTransaction: () => call({ value: { err: null, logs: [], unitsConsumed: 1_000n } }),
    sendTransaction: (wire: string) => {
      sent.push(wire);
      return call("sig");
    },
    getSignatureStatuses: () => call({ value: [{ confirmationStatus: "confirmed", err: null }] }),
  };
  return { rpc: rpc as unknown as ServerRpc, sent };
}

function decode(wire: string) {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const message = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
  if (message.version === 1) throw new Error("v1");
  return { tx, message };
}

test("operator signs init_cluster and each add_member; the admin and the relayer sign later", async () => {
  const [operator, relayer] = await Promise.all([generateKeyPairSigner(), generateKeyPairSigner()]);
  const signers = await sandboxSigners(loadOrCreateSandbox(null));
  const members = parseSandboxClusterRequest(await requestBody(signers), [operator.address, relayer.address]);
  const mint = (await generateKeyPairSigner()).address;
  const { rpc, sent } = fakeKitRpc();

  const result = await createSandboxCluster(members, { rpc, operator, relayer, mint, clusterId: 77n });
  const [cluster] = await deriveClusterPda(operator.address, 77n);
  assert.equal(result.cluster, cluster);

  // init_cluster: sent by the server, signed by relayer (fee payer) and operator.
  assert.equal(sent.length, 1);
  const init = decode(sent[0]!);
  assert.equal(init.message.staticAccounts[0], relayer.address);
  assert.ok(init.tx.signatures[relayer.address] && init.tx.signatures[operator.address]);
  const initIx = init.message.instructions[0]!;
  assert.equal(unknotInstructionName(initIx.data!), "InitCluster");
  const initData = getInitClusterInstructionDataDecoder().decode(initIx.data!);
  assert.deepEqual([initData.clusterId, initData.eligibilityDelayS, initData.minWindowS], [77n, 15n, 15n]);

  assert.equal(result.members.length, 5);
  const policy = clientRelayPolicy();
  for (const [i, role] of SANDBOX_ROLES.entries()) {
    const prepared = result.members[i]!;
    const admin = signers[role]!.admin;
    const { tx, message } = decode(prepared.transaction);
    assert.equal(message.staticAccounts[0], relayer.address, "relayer is fee payer");
    assert.deepEqual(Object.keys(tx.signatures).sort(), [relayer.address, operator.address, admin.address].sort());
    assert.equal(tx.signatures[relayer.address], null, "the relayer signs last, in /api/relay");
    assert.equal(tx.signatures[admin.address], null, "the admin signs in the browser");
    assert.ok(
      await verifySignature(operator.keyPair.publicKey, tx.signatures[operator.address] as SignatureBytes, tx.messageBytes),
      "valid operator signature",
    );

    const ix = message.instructions[0]!;
    assert.equal(unknotInstructionName(ix.data!), "AddMember");
    const data = getAddMemberInstructionDataDecoder().decode(ix.data!);
    assert.equal(data.payoutOwner, admin.address, "payout_owner = admin");
    assert.equal(data.opsKey, signers[role]!.ops.address);
    assert.equal(toHex(Uint8Array.from(data.vatHash)), members[i]!.vatHash);
    const [member] = await deriveMemberPda(cluster, Uint8Array.from(data.vatHash));
    assert.equal(prepared.member, member);
    assert.ok(ix.accountIndices?.map((k) => message.staticAccounts[k]).includes(member));

    // Without the admin's signature the relayer refuses; with it, it signs and sends.
    const rpcFake = fakeRpc();
    await assert.rejects(
      relayTransaction({ transaction: prepared.transaction }, { rpc: rpcFake, relayer, policy }),
      (e: unknown) => e instanceof RelayRejection && e.code === "MISSING_SIGNATURE",
    );
    const cosigned = await addSignatures(prepared.transaction, [admin]);
    await relayTransaction({ transaction: cosigned }, { rpc: rpcFake, relayer, policy });
    const final = decode(rpcFake.sent[0]!.wire).tx;
    for (const signer of [relayer, operator, admin]) {
      assert.ok(
        await verifySignature(signer.keyPair.publicKey, final.signatures[signer.address] as SignatureBytes, final.messageBytes),
        `valid signature of ${signer.address}`,
      );
    }
  }
});
