//! Program-wide constants (docs/IMPLEMENTATION_PLAN.md, section 4.1).

/// Token base units per euro cent (6 decimals, like EURC).
pub const CENT: u64 = 10_000;
/// Largest number of invoices one `settle_round` transaction carries.
pub const MAX_INVOICES: usize = 6;
/// Largest number of MemberRound accounts one `settle_round` transaction carries.
pub const MAX_MEMBER_ROUNDS: usize = 12;
/// Smallest allowed eligibility delay, in seconds.
pub const MIN_ELIGIBILITY_DELAY: i64 = 15;

/// Size of an SPL Token / Token-2022 mint without extensions.
pub const MINT_LEN: usize = 82;
/// Offset of `decimals` in a mint account.
pub const MINT_DECIMALS_OFFSET: usize = 44;
/// Offset of `is_initialized` in a mint account.
pub const MINT_IS_INITIALIZED_OFFSET: usize = 45;
/// Size of an SPL Token account without extensions.
pub const TOKEN_ACCOUNT_LEN: usize = 165;

pub const CLUSTER_SEED: &[u8] = b"cluster";
pub const MEMBER_SEED: &[u8] = b"member";
pub const INVOICE_SEED: &[u8] = b"inv";
pub const ROUND_SEED: &[u8] = b"round";
pub const MEMBER_ROUND_SEED: &[u8] = b"mr";
