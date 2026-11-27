// Browser side of the relayer (plan sections 6a and 6b). The member keys sign
// first; the relayer (fee payer at index 0) checks the transaction, signs last
// and sends it. These helpers never hold the relayer's key.

import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createNoopSigner,
  createTransactionMessage,
  getBase64Encoder,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  partiallySignTransaction,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
  type TransactionSigner,
} from "@solana/kit";

export interface RecentBlockhash {
  blockhash: Blockhash;
  lastValidBlockHeight: bigint;
}

/** Stand-in for the relayer in instruction builders (`payer`): it signs on the server, last. */
export function relayerPlaceholder(relayer: Address): TransactionSigner {
  return createNoopSigner(relayer);
}

/**
 * A v0 transaction (no lookup table) with the relayer as fee payer, signed by
 * `signers`; the relayer's signature slot stays empty. Returns base64 wire bytes
 * for POST /api/relay.
 */
export async function buildRelayTransaction(params: {
  relayer: Address;
  blockhash: RecentBlockhash;
  instructions: readonly Instruction[];
  signers: readonly KeyPairSigner[];
}): Promise<string> {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(params.relayer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(params.blockhash, m),
    (m) => appendTransactionMessageInstructions(params.instructions, m),
  );
  const signed = await partiallySignTransaction(
    params.signers.map((s) => s.keyPair),
    compileTransaction(message),
  );
  return getBase64EncodedWireTransaction(signed);
}

/**
 * Adds signatures to a transaction the server prepared (add_member: the
 * operator has signed, the member's admin signs here, the relayer signs last).
 */
export async function addSignatures(wireBase64: string, signers: readonly KeyPairSigner[]): Promise<string> {
  const tx = getTransactionDecoder().decode(getBase64Encoder().encode(wireBase64));
  const signed = await partiallySignTransaction(
    signers.map((s) => s.keyPair),
    tx,
  );
  return getBase64EncodedWireTransaction(signed);
}
