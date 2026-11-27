//! Unknot: multilateral set-off of debtor-accepted invoices with the least cash.
//! Source of truth: docs/SPEC.md; implementation notes: docs/IMPLEMENTATION_PLAN.md.

use anchor_lang::prelude::*;

pub mod constants;
pub mod errors;
pub mod events;
pub mod instructions;
pub mod state;

use instructions::*;

declare_id!("EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k");

#[program]
pub mod unknot {
    use super::*;

    /// 1. Create a cluster; mint and token program are fixed here.
    pub fn init_cluster(
        ctx: Context<InitCluster>,
        cluster_id: u64,
        eligibility_delay_s: i64,
        min_window_s: i64,
    ) -> Result<()> {
        instructions::init_cluster::handler(ctx, cluster_id, eligibility_delay_s, min_window_s)
    }

    /// 2. Register a member (operator + the member's admin sign).
    pub fn add_member(
        ctx: Context<AddMember>,
        vat_hash: [u8; 32],
        name: [u8; 32],
        vat: [u8; 16],
        ops_key: Pubkey,
        payout_owner: Pubkey,
    ) -> Result<()> {
        instructions::add_member::handler(ctx, vat_hash, name, vat, ops_key, payout_owner)
    }

    /// 3. Seller's ops key records an invoice.
    pub fn create_invoice(
        ctx: Context<CreateInvoice>,
        inv_key: [u8; 32],
        amount: u64,
        due_ts: i64,
        ubl_hash: [u8; 32],
    ) -> Result<()> {
        instructions::create_invoice::handler(ctx, inv_key, amount, due_ts, ubl_hash)
    }

    /// 4. Debtor's ops key accepts an invoice.
    pub fn accept_invoice(ctx: Context<AcceptInvoice>) -> Result<()> {
        instructions::accept_invoice::handler(ctx)
    }

    /// 5. Operator opens a round and fixes its solver; the vault is created idempotently.
    pub fn open_round(
        ctx: Context<OpenRound>,
        solver: Pubkey,
        funding_window_s: i64,
        settle_window_s: i64,
    ) -> Result<()> {
        instructions::open_round::handler(ctx, solver, funding_window_s, settle_window_s)
    }

    /// 6. Member deposits (or tops up) its budget for the round; 0 is allowed.
    pub fn deposit_budget(ctx: Context<DepositBudget>, amount: u64) -> Result<()> {
        instructions::deposit_budget::handler(ctx, amount)
    }

    /// 7. The round's solver closes the round in one transaction.
    /// remaining_accounts: MemberRound accounts, then one invoice per leg; both
    /// lists in strictly ascending address order.
    pub fn settle_round<'info>(
        ctx: Context<'info, SettleRound<'info>>,
        legs: Vec<Leg>,
    ) -> Result<()> {
        instructions::settle_round::handler(ctx, legs)
    }
}
