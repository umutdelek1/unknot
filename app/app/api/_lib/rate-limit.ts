// Simple fixed-window rate limit, in memory per server instance (plan section 6a-6).
// Good enough for a devnet sandbox: a restart or a second instance resets it.

const buckets = new Map<string, { windowStart: number; count: number }>();
const MAX_KEYS = 10_000;

export interface RateLimitResult {
  ok: boolean;
  /** Seconds until the current window ends (for Retry-After). */
  retryAfterS: number;
}

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): RateLimitResult {
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.windowStart >= windowMs) {
    if (buckets.size >= MAX_KEYS) {
      for (const [k, b] of buckets) if (now - b.windowStart >= windowMs) buckets.delete(k);
      if (buckets.size >= MAX_KEYS) buckets.clear();
    }
    bucket = { windowStart: now, count: 0 };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  const retryAfterS = Math.max(1, Math.ceil((bucket.windowStart + windowMs - now) / 1000));
  return { ok: bucket.count <= limit, retryAfterS };
}

/** Like rateLimit, without counting: ok while the current window still has room for one more. */
export function rateLimitPeek(key: string, limit: number, windowMs: number, now: number = Date.now()): RateLimitResult {
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.windowStart >= windowMs) return { ok: true, retryAfterS: 0 };
  const retryAfterS = Math.max(1, Math.ceil((bucket.windowStart + windowMs - now) / 1000));
  return { ok: bucket.count < limit, retryAfterS };
}

/** Client IP as seen behind Vercel / a reverse proxy; "unknown" when absent. */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("x-real-ip")?.trim() || "unknown";
}

/** Test helper. */
export function resetRateLimits(): void {
  buckets.clear();
}
