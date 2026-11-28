// Reads the RoundSettled event out of a transaction's logs. The program uses emit!, so the event is the
// "Program data: <base64>" log line of the settle_round instruction.

import { getBase64Encoder } from "@solana/kit";
import { getRoundSettledEventDecoder, type RoundSettledEvent } from "./generated/events/roundSettled.ts";

const PREFIX = "Program data: ";

/** The first RoundSettled event in `logs`, or null when there is none. Lines that are other events or malformed are skipped. */
export function parseRoundSettled(logs: readonly string[] | null | undefined): RoundSettledEvent | null {
  const encoder = getBase64Encoder();
  const decoder = getRoundSettledEventDecoder();
  for (const line of logs ?? []) {
    if (!line.startsWith(PREFIX)) continue;
    try {
      return decoder.decode(new Uint8Array(encoder.encode(line.slice(PREFIX.length))));
    } catch {
      // another event (discriminator mismatch) or malformed data
    }
  }
  return null;
}
