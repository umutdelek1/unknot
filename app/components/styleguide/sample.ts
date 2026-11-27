// STYLEGUIDE SAMPLE DATA. Used only by /styleguide. Product screens read chain accounts and events;
// nothing in this file may be imported anywhere else. Company names are the fictional demo set from packages/ubl/fixtures.

/** euros → 6-decimal units */
const u = (euros: number): bigint => BigInt(Math.round(euros * 100)) * 10_000n;

export const SAMPLE_ACCOUNTS = [
  { name: "Kantelberg Machinebouw NV", vat: "BE0471382683", owes: u(52_000), owed: u(44_500) },
  { name: "Ravelstein Staal BV", vat: "BE0726194557", owes: u(31_200), owed: u(38_700) },
  { name: "Oudemolen Kunststoffen NV", vat: "BE0813405772", owes: u(24_800.5), owed: u(27_900.5) },
  { name: "Lambermont Logistique SA", vat: "BE0652981432", owes: u(0), owed: u(72_000) },
  { name: "Zonnebeke Distributie BV", vat: "BE0941726379", owes: u(91_000), owed: u(15_900) },
] as const;

export const SAMPLE_SLIPS = [
  { status: "created", amount: u(12_000), eligibleInSeconds: null },
  { status: "accepted", amount: u(18_400), eligibleInSeconds: null },
  { status: "eligible", amount: u(9_750.5), eligibleInSeconds: 12 },
  { status: "vetoed", amount: u(6_300), eligibleInSeconds: null },
  { status: "settled", amount: u(15_400), eligibleInSeconds: null },
  { status: "partial", amount: u(22_000), remaining: u(6_600), eligibleInSeconds: null },
] as const;

export const SAMPLE_HASH = "9b74c9897bac770ffc029102a200c5de3e8d5c1e0f6d3a1b7e2f4c8a90d1e5f3";

const SIG = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
const SIG_B = "3Bxs4h24hBtQy9rw4FwYmH6V6fZxPqNnU2d8m9y1cLkTzG7sJ5aWvRq3eKo1pNdXhS2uYtMfA8gC4bVnE6rZwQ9j";

export const SAMPLE_LEDGER = [
  { id: "a", date: "2026-10-02", invoice: "RST-2026-1000", seller: "Ravelstein Staal BV", debtor: "Kantelberg Machinebouw NV", debit: u(12_000), credit: null, outstanding: u(12_000), settled: false, txSig: SIG },
  { id: "b", date: "2026-10-09", invoice: "OUK-2026-0412", seller: "Oudemolen Kunststoffen NV", debtor: "Kantelberg Machinebouw NV", debit: u(18_400), credit: null, outstanding: u(0), settled: true, txSig: SIG_B },
  { id: "c", date: "2026-10-15", invoice: "KMB-2026-0087", seller: "Kantelberg Machinebouw NV", debtor: "Zonnebeke Distributie BV", debit: u(9_750.5), credit: u(3_100.5), outstanding: u(6_650), settled: false, txSig: null },
  { id: "d", date: "2026-10-21", invoice: "LLS-2026-0231", seller: "Lambermont Logistique SA", debtor: "Ravelstein Staal BV", debit: u(22_000), credit: u(15_400), outstanding: u(6_600), settled: false, txSig: SIG },
  { id: "e", date: "2026-11-03", invoice: "ZDB-2026-0059", seller: "Zonnebeke Distributie BV", debtor: "Lambermont Logistique SA", debit: u(15_900), credit: null, outstanding: null, settled: false, txSig: null },
] as const;
