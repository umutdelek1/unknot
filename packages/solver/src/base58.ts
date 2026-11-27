// Minimal base58 (Bitcoin alphabet) codec, dependency-free.
// Used to order Solana addresses by their raw 32 bytes, which is how the
// on-chain program compares `Pubkey`s (lexicographic byte order).

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const INDEX = new Map<string, number>();
for (let i = 0; i < ALPHABET.length; i++) INDEX.set(ALPHABET.charAt(i), i);

export function base58Decode(s: string): Uint8Array {
  const le: number[] = []; // little-endian bytes of the big number
  for (const ch of s) {
    const v = INDEX.get(ch);
    if (v === undefined) throw new Error(`invalid base58 character: ${ch}`);
    let carry = v;
    for (let j = 0; j < le.length; j++) {
      carry += (le[j] as number) * 58;
      le[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      le.push(carry & 0xff);
      carry >>= 8;
    }
  }
  let zeros = 0;
  while (zeros < s.length && s.charAt(zeros) === "1") zeros++;
  const out = new Uint8Array(zeros + le.length);
  for (let i = 0; i < le.length; i++) out[zeros + i] = le[le.length - 1 - i] as number;
  return out;
}

export function base58Encode(bytes: Uint8Array): string {
  const le: number[] = []; // little-endian base58 digits
  for (const b of bytes) {
    let carry = b;
    for (let j = 0; j < le.length; j++) {
      carry += (le[j] as number) << 8;
      le[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      le.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out += "1";
  for (let i = le.length - 1; i >= 0; i--) out += ALPHABET.charAt(le[i] as number);
  return out;
}

/** Compare two base58 addresses by their decoded bytes (same order as Rust `Pubkey::cmp`). */
export function compareAddresses(a: string, b: string): number {
  const x = base58Decode(a);
  const y = base58Decode(b);
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    const d = (x[i] as number) - (y[i] as number);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}
