//! Events read by the UI and the audit page (docs/SPEC.md "Olaylar" + plan P2).

use anchor_lang::prelude::*;

#[event]
pub struct MemberAdded {
    pub cluster: Pubkey,
    pub member: Pubkey,
    pub vat_hash: [u8; 32],
    pub name: [u8; 32],
    pub vat: [u8; 16],
    pub admin: Pubkey,
    pub ops_key: Pubkey,
    pub payout_owner: Pubkey,
}

#[event]
pub struct InvoiceCreated {
    pub cluster: Pubkey,
    pub invoice: Pubkey,
    pub seller: Pubkey,
    pub debtor: Pubkey,
    pub inv_key: [u8; 32],
    pub amount: u64,
    pub due_ts: i64,
    pub ubl_hash: [u8; 32],
}

#[event]
pub struct InvoiceAccepted {
    pub invoice: Pubkey,
    pub debtor: Pubkey,
    pub accepted_at: i64,
}

#[event]
pub struct InvoiceVetoed {
    pub invoice: Pubkey,
    pub debtor: Pubkey,
}

#[event]
pub struct InvoiceReduced {
    pub invoice: Pubkey,
    pub amount: u64,
    pub new_outstanding: u64,
}

#[event]
pub struct InvoiceDisputed {
    pub invoice: Pubkey,
    pub disputed: bool,
}

#[event]
pub struct BudgetDeposited {
    pub round: Pubkey,
    pub member: Pubkey,
    /// Increase of the vault balance caused by this deposit.
    pub amount: u64,
    /// Member's budget in this round after the deposit.
    pub budget: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, Eq)]
pub struct SettledInvoice {
    pub invoice: Pubkey,
    pub x: u64,
    /// Outstanding amount before this settlement.
    pub prev_outstanding: u64,
}

#[event]
pub struct RoundSettled {
    pub round: Pubkey,
    pub invoices: Vec<SettledInvoice>,
    pub total_x: u64,
}

#[event]
pub struct Claimed {
    pub round: Pubkey,
    pub member: Pubkey,
    pub amount: u64,
}

#[event]
pub struct RoundAborted {
    pub round: Pubkey,
}
