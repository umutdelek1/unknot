// Limits that keep one visitor from spending the sandbox's devnet SOL for everyone (security review 2, H-1 and M-4).
// Server only.
//
//   - Every server route that makes the relayer pay (cluster, add-member, fund, open-round, settle, attack) stops at
//     the same floor as /api/relay: below RELAYER_MIN_BALANCE the sandbox is read-only until the relayer is refilled.
//   - A sandbox cluster holds the demo's five members and at most MAX_SANDBOX_INVOICES invoices (checked on chain,
//     so it holds across server instances), and one IP creates at most CLUSTERS_PER_IP_PER_HOUR clusters.

import { RelayRejection } from "./relay-policy.ts";

/** Below this the relayer pays nothing more: 0.5 SOL (plan 6a-6). */
export const RELAYER_MIN_BALANCE = 500_000_000n;

/** The demo cluster: M, S1, S2, L, D. */
export const MAX_SANDBOX_MEMBERS = 5;
/** Ten demo invoices, one fake per "ineligible" attempt on the Fraud desk, and room to upload a few more. */
export const MAX_SANDBOX_INVOICES = 30;
/** Per IP, in memory per server instance (like every rate limit here). */
export const CLUSTERS_PER_IP_PER_HOUR = 10;

/** Throws RELAYER_LOW_BALANCE (503) below the relayer floor; `balance` reads the relayer's lamports. */
export async function requireRelayerFloor(balance: () => Promise<bigint>): Promise<void> {
  if ((await balance()) < RELAYER_MIN_BALANCE) {
    throw new RelayRejection(
      "RELAYER_LOW_BALANCE",
      "The sandbox relayer is out of devnet SOL; the sandbox is read-only until it is refilled.",
      503,
    );
  }
}
