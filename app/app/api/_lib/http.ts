// Shared helpers for the API route handlers.

import { address, type Address } from "@solana/kit";
import { ProgramRejection } from "./confirm.ts";
import { clientIp, rateLimit } from "./rate-limit.ts";
import { RelayRejection } from "./relay-policy.ts";

export class BadRequest extends Error {}

/** The request does not fit the chain state; `code` is the SPEC name the program would answer with. */
export class Conflict extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Positive integer from an environment variable; unset, empty or invalid values give `fallback`. */
export function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

/** Per-IP limit for one route; returns a 429 response when exceeded, else null. */
export function limited(req: Request, route: string, limit: number, windowMs = 60_000): Response | null {
  const r = rateLimit(`${route}:${clientIp(req.headers)}`, limit, windowMs);
  if (r.ok) return null;
  return json({ error: "RATE_LIMITED", message: "Too many requests; try again shortly." }, 429, {
    "retry-after": String(r.retryAfterS),
  });
}

/** Parses a JSON object body of at most `maxBytes`. */
export async function readJson(req: Request, maxBytes = 8_192): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > maxBytes) throw new BadRequest("request body too large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new BadRequest("request body is not JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) throw new BadRequest("request body must be an object");
  return body as Record<string, unknown>;
}

export function str(body: Record<string, unknown>, key: string, maxLength = 256): string {
  const v = body[key];
  if (typeof v !== "string" || v.length === 0 || v.length > maxLength) throw new BadRequest(`"${key}" must be a non-empty string`);
  return v;
}

export function addr(body: Record<string, unknown>, key: string): Address {
  try {
    return address(str(body, key, 64));
  } catch {
    throw new BadRequest(`"${key}" must be a base58 address`);
  }
}

/** Maps thrown errors to JSON responses without leaking internals. */
export function errorResponse(e: unknown): Response {
  // The program's own refusal: `error` is its SPEC name, so the screens show it as such.
  if (e instanceof ProgramRejection) return json({ error: e.errorName, message: e.message, details: e.details }, 422);
  if (e instanceof RelayRejection) return json({ error: e.code, message: e.message, details: e.details }, e.status);
  if (e instanceof Conflict) return json({ error: e.code, message: e.message }, 409);
  if (e instanceof BadRequest) return json({ error: "BAD_REQUEST", message: e.message }, 400);
  console.error(e);
  return json({ error: "INTERNAL", message: "Unexpected server error." }, 500);
}
