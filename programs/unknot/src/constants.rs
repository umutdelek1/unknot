//! Program-wide constants (docs/IMPLEMENTATION_PLAN.md, section 4.1).

/// Token base units per euro cent (6 decimals, like EURC).
pub const CENT: u64 = 10_000;
/// Largest number of invoices one `settle_round` transaction carries.
pub const MAX_INVOICES: usize = 6;
/// Largest number of MemberRound accounts one `settle_round` transaction carries.
pub const MAX_MEMBER_ROUNDS: usize = 12;
/// Smallest allowed eligibility delay, in seconds.
pub const MIN_ELIGIBILITY_DELAY: i64 = 15;
