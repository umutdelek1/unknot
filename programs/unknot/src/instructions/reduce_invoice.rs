//! reduce_invoice (docs/SPEC.md, Talimatlar #11, Should; plan sections 1.3,
//! 1.5 and P2): the seller's ops key lowers what is still owed on its own
//! invoice (for example after a Credit Note).
//!
//! `active_round == 0` keeps the solver's snapshot intact while a round is in
//! Funding; it is not a safety rule. settle_round checks x <= outstanding at
//! settlement time, so a settlement built before a reduction fails cleanly with
//! ExceedsOutstanding (attack matrix row 18).

use anchor_lang::prelude::*;

use crate::{
    constants::*,
    errors::UnknotError,
    events::InvoiceReduced,
    state::{Cluster, Invoice, Member},
};

#[derive(Accounts)]
pub struct ReduceInvoice<'info> {
    pub seller_ops: Signer<'info>,
    #[account(constraint = seller.ops_key == seller_ops.key() @ UnknotError::Unauthorized)]
    pub seller: Account<'info, Member>,
    #[account(mut, constraint = invoice.seller == seller.key() @ UnknotError::Unauthorized)]
    pub invoice: Account<'info, Invoice>,
    #[account(
        address = invoice.cluster @ UnknotError::WrongCluster,
        constraint = cluster.active_round == 0 @ UnknotError::RoundAlreadyActive,
    )]
    pub cluster: Account<'info, Cluster>,
}

pub fn handler(ctx: Context<ReduceInvoice>, amount: u64) -> Result<()> {
    // Zero is NotCentMultiple, like create_invoice and settle_round (plan 1.5, P5).
    require!(
        amount > 0 && amount % CENT == 0,
        UnknotError::NotCentMultiple
    );
    let invoice = &mut ctx.accounts.invoice;
    require!(
        amount <= invoice.outstanding,
        UnknotError::ExceedsOutstanding
    );
    invoice.outstanding = invoice
        .outstanding
        .checked_sub(amount)
        .ok_or(UnknotError::MathOverflow)?;

    emit!(InvoiceReduced {
        invoice: invoice.key(),
        amount,
        new_outstanding: invoice.outstanding,
    });
    Ok(())
}
