// unknot events from a transaction's logs. The program uses emit!, so each event is a
// "Program data: <base64>" line written while unknot is the running program. The invoke
// stack is followed through the log, so a "Program data:" line written by any other
// program in the same transaction is never taken for an unknot event.

import { getBase64Encoder, type Address, type ReadonlyUint8Array } from "@solana/kit";
import {
  BUDGET_DEPOSITED_EVENT_DISCRIMINATOR,
  CLAIMED_EVENT_DISCRIMINATOR,
  INVOICE_REDUCED_EVENT_DISCRIMINATOR,
  ROUND_SETTLED_EVENT_DISCRIMINATOR,
  getBudgetDepositedEventDecoder,
  getClaimedEventDecoder,
  getInvoiceReducedEventDecoder,
  getRoundSettledEventDecoder,
  type BudgetDepositedEvent,
  type ClaimedEvent,
  type InvoiceReducedEvent,
  type RoundSettledEvent,
} from "./generated/events/index.ts";
import { UNKNOT_PROGRAM_ADDRESS } from "./generated/programs/index.ts";

/** The events the audit reads. Other unknot events are skipped. */
export type AuditEvent =
  | { name: "RoundSettled"; data: RoundSettledEvent }
  | { name: "Claimed"; data: ClaimedEvent }
  | { name: "BudgetDeposited"; data: BudgetDepositedEvent }
  | { name: "InvoiceReduced"; data: InvoiceReducedEvent };

const DATA = "Program data: ";
const INVOKE = /^Program (\S+) invoke \[\d+\]$/;
const LEAVE = /^Program (\S+) (success|failed)/;

function startsWith(bytes: Uint8Array, prefix: ReadonlyUint8Array): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) if (bytes[i] !== prefix[i]) return false;
  return true;
}

function decodeEvent(bytes: Uint8Array): AuditEvent | null {
  try {
    if (startsWith(bytes, ROUND_SETTLED_EVENT_DISCRIMINATOR)) return { name: "RoundSettled", data: getRoundSettledEventDecoder().decode(bytes) };
    if (startsWith(bytes, CLAIMED_EVENT_DISCRIMINATOR)) return { name: "Claimed", data: getClaimedEventDecoder().decode(bytes) };
    if (startsWith(bytes, BUDGET_DEPOSITED_EVENT_DISCRIMINATOR)) {
      return { name: "BudgetDeposited", data: getBudgetDepositedEventDecoder().decode(bytes) };
    }
    if (startsWith(bytes, INVOICE_REDUCED_EVENT_DISCRIMINATOR)) {
      return { name: "InvoiceReduced", data: getInvoiceReducedEventDecoder().decode(bytes) };
    }
  } catch {
    // malformed event data
  }
  return null;
}

/**
 * Events written by `program` (default: unknot), in log order. Pass only the logs of a
 * successful transaction: a failed one may have logged events before it failed.
 */
export function parseUnknotEvents(
  logs: readonly string[] | null | undefined,
  program: Address = UNKNOT_PROGRAM_ADDRESS,
): AuditEvent[] {
  const stack: string[] = [];
  const out: AuditEvent[] = [];
  const b64 = getBase64Encoder();
  for (const line of logs ?? []) {
    const invoke = INVOKE.exec(line);
    if (invoke) {
      stack.push(invoke[1]!);
      continue;
    }
    const leave = LEAVE.exec(line);
    if (leave) {
      if (stack[stack.length - 1] === leave[1]) stack.pop();
      continue;
    }
    if (!line.startsWith(DATA) || stack[stack.length - 1] !== program) continue;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(b64.encode(line.slice(DATA.length)));
    } catch {
      continue;
    }
    const event = decodeEvent(bytes);
    if (event) out.push(event);
  }
  return out;
}
