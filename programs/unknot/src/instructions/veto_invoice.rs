//! veto_invoice (docs/SPEC.md, Talimatlar #10; plan sections 1.3 and 1.5): the
//! debtor's admin key rejects an accepted invoice inside the eligibility delay,
//! the defence against fake debt accepted with a stolen ops key.

use anchor_lang::prelude::*;

use crate::{
    errors::UnknotError,
    events::InvoiceVetoed,
    state::{Cluster, Invoice, InvoiceStatus, Member},
};

#[derive(Accounts)]
pub struct VetoInvoice<'info> {
    pub debtor_admin: Signer<'info>,
    #[account(constraint = debtor.admin == debtor_admin.key() @ UnknotError::Unauthorized)]
    pub debtor: Account<'info, Member>,
    #[account(
        mut,
        constraint = invoice.debtor == debtor.key() @ UnknotError::NotDebtor,
        constraint = invoice.status == InvoiceStatus::Accepted @ UnknotError::InvalidInvoiceStatus,
    )]
    pub invoice: Account<'info, Invoice>,
    #[account(address = invoice.cluster @ UnknotError::WrongCluster)]
    pub cluster: Account<'info, Cluster>,
}

pub fn handler(ctx: Context<VetoInvoice>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let invoice = &mut ctx.accounts.invoice;
    let eligible_at = invoice
        .accepted_at
        .checked_add(ctx.accounts.cluster.eligibility_delay_s)
        .ok_or(UnknotError::MathOverflow)?;
    require!(now < eligible_at, UnknotError::DeadlinePassed);
    invoice.status = InvoiceStatus::Vetoed;

    emit!(InvoiceVetoed {
        invoice: invoice.key(),
        debtor: invoice.debtor,
    });
    Ok(())
}
