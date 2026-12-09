import posthog, { type CaptureResult } from "posthog-js";

/**
 * Product analytics (PostHog), off unless NEXT_PUBLIC_POSTHOG_KEY and NEXT_PUBLIC_POSTHOG_HOST are both set.
 *
 * Privacy rules, enforced here rather than at each call site:
 * - Only the events listed in EVENTS (plus page views and page leaves) are sent; everything else is dropped.
 * - Event properties are small enums, round numbers and booleans. Never addresses, signatures, amounts,
 *   company names, invoice contents or error messages.
 * - Query strings and fragments are stripped from every URL property, so audit links (?round=…) never leave.
 * - No autocapture, session recording, heatmaps, surveys, feature flags or remote scripts.
 */

type RoundNumber = { round_number: number };

/** Every custom event and the exact properties it may carry. */
export interface AnalyticsEvents {
  sandbox_create_started: Record<string, never>;
  sandbox_create_completed: Record<string, never>;
  invoice_file_selected: { source: "suggested" | "own_file" };
  invoice_created: Record<string, never>;
  invoice_accepted: Record<string, never>;
  round_opened: RoundNumber & { with_budget: boolean };
  netting_solved: RoundNumber;
  round_settled: RoundNumber;
  payout_claimed: RoundNumber & { scope: "one" | "all" };
  round_aborted: RoundNumber;
  fraud_attempted: { attack: "claim" | "overbudget" | "ineligible" | "duplicate"; refused: boolean };
  audit_completed: { all_passed: boolean; custom_rpc: boolean };
  start_over_confirmed: Record<string, never>;
  language_changed: { language: string };
  action_failed: {
    action: "sandbox_create" | "invoice_create" | "invoice_accept" | "round_open" | "fund" | "solve" | "settle" | "claim" | "abort";
  };
}

export type AnalyticsEvent = keyof AnalyticsEvents;

const EVENTS = new Set<string>([
  "$pageview",
  "$pageleave",
  "sandbox_create_started",
  "sandbox_create_completed",
  "invoice_file_selected",
  "invoice_created",
  "invoice_accepted",
  "round_opened",
  "netting_solved",
  "round_settled",
  "payout_claimed",
  "round_aborted",
  "fraud_attempted",
  "audit_completed",
  "start_over_confirmed",
  "language_changed",
  "action_failed",
] satisfies (AnalyticsEvent | "$pageview" | "$pageleave")[]);

let enabled = false;

/** Removes the query string and fragment from a URL-like value. */
export function stripUrl(value: string): string {
  const cut = value.search(/[?#]/);
  return cut === -1 ? value : value.slice(0, cut);
}

function scrub(bag: Record<string, unknown> | undefined): void {
  if (!bag) return;
  for (const [key, value] of Object.entries(bag)) {
    const k = key.toLowerCase();
    if (typeof value === "string" && (k.includes("url") || k.includes("referrer") || k.includes("pathname"))) {
      bag[key] = stripUrl(value);
    }
  }
}

/** Last check before anything leaves the browser: drops unknown events and strips URLs. */
export function beforeSend(result: CaptureResult | null): CaptureResult | null {
  if (!result || !EVENTS.has(result.event)) return null;
  scrub(result.properties);
  scrub(result.$set as Record<string, unknown> | undefined);
  scrub(result.$set_once as Record<string, unknown> | undefined);
  return result;
}

/** Called once from instrumentation-client.ts. A missing key or host leaves analytics off; never throws. */
export function initAnalytics(): void {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim();
  if (!key || !host || typeof window === "undefined") return;
  try {
    posthog.init(key, {
      api_host: host,
      // Page views on first load and on every client-side navigation (App Router).
      capture_pageview: "history_change",
      capture_pageleave: true,
      person_profiles: "identified_only",
      autocapture: false,
      rageclick: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_performance: false,
      capture_exceptions: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      advanced_disable_feature_flags: true,
      mask_all_text: true,
      mask_all_element_attributes: true,
      before_send: beforeSend,
    });
    enabled = true;
  } catch {
    enabled = false;
  }
}

/** Sends one product event. A no-op when analytics is off; never throws into the app. */
export function track<E extends AnalyticsEvent>(
  event: E,
  ...props: AnalyticsEvents[E] extends Record<string, never> ? [] : [AnalyticsEvents[E]]
): void {
  if (!enabled) return;
  try {
    posthog.capture(event, props[0]);
  } catch {
    // Analytics must never break the sandbox.
  }
}

/** Round ids are u64 on-chain; the sandbox only ever reaches small numbers. */
export function roundNumber(id: bigint): number {
  return Number(id);
}
