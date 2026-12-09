// Analytics privacy guard: unknown events are dropped, URLs lose their query and fragment, and tracking is a
// no-op while PostHog is not configured.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaptureResult } from "posthog-js";
import { beforeSend, stripUrl, track } from "../lib/analytics.ts";

const result = (event: string, properties: Record<string, unknown> = {}): CaptureResult =>
  ({ uuid: "u", event, properties, $set: {}, $set_once: {} }) as unknown as CaptureResult;

test("stripUrl removes the query string and the fragment", () => {
  assert.equal(stripUrl("https://unknot-phi.vercel.app/audit?round=AbC123#x"), "https://unknot-phi.vercel.app/audit");
  assert.equal(stripUrl("https://unknot-phi.vercel.app/round"), "https://unknot-phi.vercel.app/round");
  assert.equal(stripUrl("/audit#top"), "/audit");
});

test("beforeSend drops events outside the allowlist", () => {
  for (const name of ["$autocapture", "$rageclick", "$exception", "$snapshot", "$web_vitals", "$identify", "custom"]) {
    assert.equal(beforeSend(result(name)), null, name);
  }
  assert.equal(beforeSend(null), null);
});

test("beforeSend keeps known events and strips every URL-like property", () => {
  const out = beforeSend({
    ...result("$pageview", {
      $current_url: "https://unknot-phi.vercel.app/audit?round=So1anaAddr",
      $referrer: "https://x.com/0xUnknot?s=20",
      $pathname: "/audit",
      round_number: 2,
    }),
    $set_once: { $initial_current_url: "https://unknot-phi.vercel.app/audit?cluster=Addr&n=1" },
  } as unknown as CaptureResult);
  assert.ok(out);
  assert.equal(out.properties.$current_url, "https://unknot-phi.vercel.app/audit");
  assert.equal(out.properties.$referrer, "https://x.com/0xUnknot");
  assert.equal(out.properties.$pathname, "/audit");
  assert.equal(out.properties.round_number, 2);
  assert.equal((out.$set_once as Record<string, unknown>).$initial_current_url, "https://unknot-phi.vercel.app/audit");
  assert.ok(beforeSend(result("round_settled", { round_number: 1 })));
});

test("track is a no-op without configuration", () => {
  assert.doesNotThrow(() => track("invoice_created"));
  assert.doesNotThrow(() => track("round_settled", { round_number: 1 }));
});
