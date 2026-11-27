use anchor_lang::prelude::*;

use crate::{
    errors::UnknotError,
    events::InvoiceAccepted,
    state::{Invoice, InvoiceStatus, Member},
};

#[derive(Accounts)]
pub struct AcceptInvoice<'info> {
    pub debtor_ops: Signer<'info>,
    #[account(constraint = debtor.ops_key == debtor_ops.key() @ UnknotError::NotDebtor)]
    pub debtor: Account<'info, Member>,
    #[account(
        mut,
        constraint = invoice.debtor == debtor.key() @ UnknotError::NotDebtor,
        constraint = invoice.status == InvoiceStatus::Created @ UnknotError::InvalidInvoiceStatus,
    )]
    pub invoice: Account<'info, Invoice>,
}

pub fn handler(ctx: Context<AcceptInvoice>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let invoice = &mut ctx.accounts.invoice;
    invoice.status = InvoiceStatus::Accepted;
    invoice.accepted_at = now;

    emit!(InvoiceAccepted {
        invoice: invoice.key(),
        debtor: invoice.debtor,
        accepted_at: now,
    });
    Ok(())
}
