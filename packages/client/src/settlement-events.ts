// Reads the RoundSettled event out of a transaction's logs. The program uses emit!, so the event is a
// "Program data: <base64>" log line written while unknot is the running program. parseUnknotEvents follows the
// invoke stack, so a RoundSettled-shaped line written by any other program is never taken for it (review 2, L-1).

import type { RoundSettledEvent } from "./generated/events/roundSettled.ts";
import { parseUnknotEvents } from "./events.ts";

/** The first RoundSettled event unknot wrote in `logs`, or null when there is none. Other events are skipped. */
export function parseRoundSettled(logs: readonly string[] | null | undefined): RoundSettledEvent | null {
  for (const event of parseUnknotEvents(logs)) if (event.name === "RoundSettled") return event.data;
  return null;
}
