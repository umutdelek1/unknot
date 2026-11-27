//! Error codes. Names and order match docs/SPEC.md ("Hata kodları"); the UI
//! shows them by name. Cases without a dedicated name follow plan section 1.5.

use anchor_lang::prelude::*;

#[error_code]
pub enum UnknotError {
    #[msg("Token program must be SPL Token or Token-2022 and own the mint")]
    InvalidTokenProgram,
    #[msg("Mint is not supported (Token-2022 mints must have no extensions) or does not match the cluster")]
    UnsupportedMint,
    #[msg("Seller and debtor are the same member")]
    SelfInvoice,
    #[msg("Amount must be a positive multiple of one cent")]
    NotCentMultiple,
    #[msg("Signer is not the debtor of this invoice")]
    NotDebtor,
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("Member is not active")]
    MemberNotActive,
    #[msg("Account belongs to another cluster")]
    WrongCluster,
    #[msg("Invoice status does not allow this action")]
    InvalidInvoiceStatus,
    #[msg("Cluster already has an active round")]
    RoundAlreadyActive,
    #[msg("Window or delay is shorter than allowed")]
    WindowTooShort,
    #[msg("Round is not in the required state")]
    WrongPhase,
    #[msg("Deadline has passed")]
    DeadlinePassed,
    #[msg("Deadline has not been reached")]
    DeadlineNotReached,
    #[msg("Signer is not the round's solver")]
    NotSolver,
    #[msg("Accounts are not in strictly ascending address order")]
    AccountsNotSorted,
    #[msg("Too many invoices in one settlement")]
    TooManyInvoices,
    #[msg("Invalid account (owner, discriminator, writability or count)")]
    InvalidAccount,
    #[msg("Account belongs to another round")]
    WrongRound,
    #[msg("Member accounts do not match the invoice")]
    MemberMismatch,
    #[msg("Invoice is not yet eligible")]
    NotYetEligible,
    #[msg("Invoice is not due")]
    NotDue,
    #[msg("Amount exceeds the outstanding amount")]
    ExceedsOutstanding,
    #[msg("Settlement exceeds a member's budget")]
    BudgetDeficit,
    #[msg("Net positions do not sum to zero")]
    NonZeroNetSum,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Destination is not the member's payout account")]
    WrongPayoutAccount,
    #[msg("Vault is not the round's associated token account")]
    BadVault,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}
