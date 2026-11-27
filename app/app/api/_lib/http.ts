// JSON responses and errors for the API routes. Server only.

import { unknotErrorName } from "@unknot/client";

/** An error with an HTTP status and a stable code the UI can show. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;
  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/** JSON with bigints as decimal strings (amounts are u64 base units). */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(
    JSON.stringify(body, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v)),
    { status, headers: { "content-type": "application/json", ...headers } },
  );
}

/** ApiError / RelayRejection (anything with `code` and `status`) → JSON; everything else → 500. */
export function errorResponse(e: unknown): Response {
  if (e instanceof Error && "code" in e && "status" in e && typeof e.status === "number") {
    const { code, message, status } = e as Error & { code: string; status: number; details?: unknown };
    const details = (e as { details?: unknown }).details;
    return json({ error: code, message, ...(details === undefined ? {} : { details }) }, status);
  }
  console.error(e);
  return json({ error: "INTERNAL", message: "internal error" }, 500);
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError("BAD_REQUEST", "body must be JSON", 400);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new ApiError("BAD_REQUEST", "body must be a JSON object", 400);
  }
  return body as Record<string, unknown>;
}

/**
 * The failing instruction and unknot error name of a transaction error
 * (`{ InstructionError: [i, { Custom: code }] }`), when there is one.
 */
export function describeTransactionError(err: unknown): { instruction?: number; code?: number; name?: string } {
  if (typeof err !== "object" || err === null || !("InstructionError" in err)) return {};
  const ie = (err as { InstructionError: unknown }).InstructionError;
  if (!Array.isArray(ie)) return {};
  const [index, detail] = ie as [unknown, unknown];
  const instruction = typeof index === "number" || typeof index === "bigint" ? Number(index) : undefined;
  if (typeof detail === "object" && detail !== null && "Custom" in detail) {
    const code = Number((detail as { Custom: number | bigint }).Custom);
    return { instruction, code, name: unknotErrorName(code) ?? undefined };
  }
  return { instruction };
}
