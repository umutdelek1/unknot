//! Program accounts (docs/SPEC.md, "Hesap yapıları"; plan section 1.2).
//! Invoice and Round accounts are never closed.

use anchor_lang::prelude::*;

/// Seeds: ["cluster", operator, cluster_id (u64 LE)].
#[account]
#[derive(InitSpace)]
pub struct Cluster {
    pub operator: Pubkey,
    /// Fixed at init: the only mint this cluster's rounds accept.
    pub mint: Pubkey,
    /// Fixed at init: SPL Token or Token-2022 (no extensions).
    pub token_program: Pubkey,
    pub eligibility_delay_s: i64,
    pub min_window_s: i64,
    pub round_counter: u64,
    /// Id of the round in Funding, 0 = none.
    pub active_round: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum MemberStatus {
    Active,
    Suspended,
}

/// Seeds: ["member", cluster, vat_hash].
#[account]
#[derive(InitSpace)]
pub struct Member {
    pub cluster: Pubkey,
    /// sha256(normalize(VAT number)); normalization happens on the client.
    pub vat_hash: [u8; 32],
    /// Display name written by the operator (UTF-8, zero-padded).
    pub name: [u8; 32],
    /// Normalized VAT number (ASCII, zero-padded); sha256 of it equals `vat_hash`.
    pub vat: [u8; 16],
    pub admin: Pubkey,
    pub ops_key: Pubkey,
    /// Fixed at registration: claims go only to ATA(payout_owner, mint, token_program).
    pub payout_owner: Pubkey,
    pub status: MemberStatus,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum InvoiceStatus {
    Created,
    Accepted,
    Vetoed,
    Disputed,
}

/// Seeds: ["inv", cluster, seller Member, inv_key].
#[account]
#[derive(InitSpace)]
pub struct Invoice {
    pub cluster: Pubkey,
    /// sha256(normalize(invoice number) || 0x00 || year).
    pub inv_key: [u8; 32],
    /// Seller (creditor) Member account.
    pub seller: Pubkey,
    /// Debtor Member account.
    pub debtor: Pubkey,
    /// 6-decimal base units, cent multiple.
    pub amount: u64,
    pub outstanding: u64,
    pub due_ts: i64,
    pub ubl_hash: [u8; 32],
    pub status: InvoiceStatus,
    pub accepted_at: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum RoundState {
    Funding,
    Settled,
    Aborted,
}

/// Seeds: ["round", cluster, round_id (u64 LE)]. round_id = ++cluster.round_counter.
#[account]
#[derive(InitSpace)]
pub struct Round {
    pub cluster: Pubkey,
    pub id: u64,
    pub state: RoundState,
    pub solver: Pubkey,
    pub cutoff_ts: i64,
    pub funding_deadline: i64,
    pub settle_deadline: i64,
    pub total_budget: u64,
    pub total_x: u64,
    pub bump: u8,
}

/// Seeds: ["mr", round, member].
#[account]
#[derive(InitSpace)]
pub struct MemberRound {
    pub round: Pubkey,
    pub member: Pubkey,
    pub budget: u64,
    pub net: i128,
    pub claimed: bool,
    pub bump: u8,
}
