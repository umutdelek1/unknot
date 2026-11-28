import { STORAGE_KEY } from "@unknot/client";
import { clearMeta } from "./meta.ts";
import { SANDBOX_TOKEN_KEY } from "./token.ts";

export const WELCOME_KNOT_KEY = "unknot:welcome-knot-played";
let played = false;

function storage(kind: "localStorage" | "sessionStorage"): Storage | null {
  try {
    return globalThis[kind] ?? null;
  } catch {
    return null;
  }
}

/** The welcome illustration plays once per tab, or once in memory if storage is blocked. */
export function reserveWelcomeKnot(): boolean {
  if (played) return false;
  played = true;
  try {
    const session = storage("sessionStorage");
    if (session?.getItem(WELCOME_KNOT_KEY)) return false;
    session?.setItem(WELCOME_KNOT_KEY, "1");
  } catch {
    // The in-memory flag still applies.
  }
  return true;
}

export function clearDemoStorage(
  local: Pick<Storage, "setItem" | "removeItem"> | null = storage("localStorage"),
  session: Pick<Storage, "removeItem"> | null = storage("sessionStorage"),
): void {
  for (const key of [STORAGE_KEY, SANDBOX_TOKEN_KEY]) {
    try {
      local?.removeItem(key);
    } catch {
      // Storage may be blocked. The provider can still forget the in-memory demo.
    }
  }
  clearMeta(local);
  played = false;
  try {
    session?.removeItem(WELCOME_KNOT_KEY);
  } catch {
    // Resetting the in-memory flag still allows the illustration to replay.
  }
}
