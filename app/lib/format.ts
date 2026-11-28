// Amount and identifier formatting (DESIGN §4, §12).
//
// Amounts arrive as bigint in the program's 6-decimal units (1 EUR = 1_000_000).
// Anything that cannot be read from chain is `null` and prints as an em dash, never as 0.

export const EM_DASH = "—";
const MINUS = "−";
const UNITS_PER_EUR = 1_000_000n;

const eurOptions = { style: "currency", currency: "EUR", maximumFractionDigits: 2 } as const;
// §4 and §12: cents are shown only when non-zero, and then always with two digits.
// Whole-euro amounts use the first formatter (€3,100), amounts with cents the second (€3,100.50).
const eurWhole = new Intl.NumberFormat("en-IE", { ...eurOptions, minimumFractionDigits: 0 });
const eurCents = new Intl.NumberFormat("en-IE", { ...eurOptions, minimumFractionDigits: 2 });

function fmtEur(value: number | `${number}`): string {
  const n = Number(value);
  return (Number.isInteger(Math.round(n * 100) / 100) ? eurWhole : eurCents).format(value as number);
}

/** `€37,900`, `€3,100.50`, `−€8,500`; `null` → "—". Input is in 6-decimal units. */
export function formatUnits(units: bigint | null | undefined): string {
  if (units === null || units === undefined) return EM_DASH;
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const whole = abs / UNITS_PER_EUR;
  const frac = (abs % UNITS_PER_EUR).toString().padStart(6, "0");
  const text = fmtEur(`${whole}.${frac}` as `${number}`);
  return negative ? `${MINUS}${text}` : text;
}

/** Whole-euro helper for counting animations. `value` is in euros (may be fractional). */
export function formatEuros(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EM_DASH;
  const text = fmtEur(Math.abs(value));
  return value < 0 ? `${MINUS}${text}` : text;
}

/** 6-decimal units → euros as a JS number, for animation only (never for settlement math). */
export function unitsToEuros(units: bigint): number {
  return Number(units) / Number(UNITS_PER_EUR);
}

/** `7xKX…9fQa`: first four and last four characters. */
export function shortKey(value: string | null | undefined): string {
  if (!value) return EM_DASH;
  if (value.length <= 10) return value;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

/** `m:ss`, for countdowns. */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** `HH:MM:SS` in UTC from a unix timestamp in seconds. */
export function formatClock(unixSeconds: number | null | undefined): string {
  if (unixSeconds === null || unixSeconds === undefined) return EM_DASH;
  return new Date(unixSeconds * 1000).toISOString().slice(11, 19);
}

/** `27 Nov 2026` from an ISO date or unix seconds; unreadable → "—". */
export function formatDate(value: string | number | null | undefined, language: "en" | "tr" = "en"): string {
  if (value === null || value === undefined) return EM_DASH;
  const d = typeof value === "number" ? new Date(value * 1000) : new Date(value);
  if (Number.isNaN(d.getTime())) return EM_DASH;
  return d.toLocaleDateString(language === "tr" ? "tr-TR" : "en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** Up to two initials for a monogram: "Kantelberg Machinebouw NV" → "KM". */
export function initials(name: string): string {
  const words = name.split(/\s+/).filter((w) => /^\p{L}/u.test(w));
  const picked = words.length >= 2 ? [words[0]!, words[1]!] : words;
  return picked
    .map((w) => w[0]!.toUpperCase())
    .join("")
    .slice(0, 2);
}

/** Lamports (decimal string or bigint) as SOL with two decimals, for the relayer notice: `0.31 SOL`. */
export function formatSol(lamports: string | bigint): string {
  const l = BigInt(lamports);
  const hundredths = (l * 100n) / 1_000_000_000n;
  return `${hundredths / 100n}.${(hundredths % 100n).toString().padStart(2, "0")} SOL`;
}
