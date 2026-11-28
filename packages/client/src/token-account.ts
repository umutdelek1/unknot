// Balance of an SPL Token / Token-2022 account without extensions, from its raw bytes.
// Layout: mint (32) · owner (32) · amount (u64 LE) · …; 165 bytes.

const AMOUNT_OFFSET = 64;
const MIN_LENGTH = 165;

export function tokenAccountAmount(data: Uint8Array): bigint {
  if (data.length < MIN_LENGTH) throw new RangeError(`token account data is ${data.length} bytes, expected at least ${MIN_LENGTH}`);
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(AMOUNT_OFFSET, true);
}
