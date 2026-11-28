// The cluster token (issued by /api/sandbox/cluster) lives in this browser next to the keys.

import type { Address } from "@solana/kit";

export const SANDBOX_TOKEN_KEY = "unknot:sandbox:token:v1";

export function writeToken(cluster: Address, token: string): void {
  try {
    localStorage.setItem(SANDBOX_TOKEN_KEY, JSON.stringify({ cluster, token }));
  } catch {
    // blocked storage: the token then lives only as long as the page state does
  }
}

export function readToken(cluster: Address | null): string | null {
  if (!cluster) return null;
  try {
    const raw = localStorage.getItem(SANDBOX_TOKEN_KEY);
    const v = raw ? (JSON.parse(raw) as { cluster?: string; token?: string }) : null;
    return v?.cluster === cluster && typeof v.token === "string" ? v.token : null;
  } catch {
    return null;
  }
}
