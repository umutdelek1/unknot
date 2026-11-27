use anchor_lang::prelude::*;

use crate::{
    constants::*,
    errors::UnknotError,
    events::InvoiceCreated,
    state::{Cluster, Invoice, InvoiceStatus, Member, MemberStatus},
};

#[derive(Accounts)]
#[instruction(inv_key: [u8; 32])]
pub struct CreateInvoice<'info> {
    pub seller_ops: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub cluster: Account<'info, Cluster>,
    #[account(
        constraint = seller.cluster == cluster.key() @ UnknotError::WrongCluster,
        constraint = seller.status == MemberStatus::Active @ UnknotError::MemberNotActive,
        constraint = seller.ops_key == seller_ops.key() @ UnknotError::Unauthorized,
    )]
    pub seller: Account<'info, Member>,
    #[account(
        constraint = debtor.key() != seller.key() @ UnknotError::SelfInvoice,
        constraint = debtor.cluster == cluster.key() @ UnknotError::WrongCluster,
        constraint = debtor.status == MemberStatus::Active @ UnknotError::MemberNotActive,
    )]
    pub debtor: Account<'info, Member>,
    /// The seller's Member address is part of the seeds, so no other seller can
    /// take this address; a second invoice with the same key fails with the
    /// System Program's "already in use" error.
    #[account(
        init,
        payer = payer,
        space = 8 + Invoice::INIT_SPACE,
        seeds = [INVOICE_SEED, cluster.key().as_ref(), seller.key().as_ref(), inv_key.as_ref()],
        bump,
    )]
    pub invoice: Account<'info, Invoice>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<CreateInvoice>,
    inv_key: [u8; 32],
    amount: u64,
    due_ts: i64,
    ubl_hash: [u8; 32],
) -> Result<()> {
    require!(
        amount > 0 && amount % CENT == 0,
        UnknotError::NotCentMultiple
    );

    let invoice = &mut ctx.accounts.invoice;
    invoice.cluster = ctx.accounts.cluster.key();
    invoice.inv_key = inv_key;
    invoice.seller = ctx.accounts.seller.key();
    invoice.debtor = ctx.accounts.debtor.key();
    invoice.amount = amount;
    invoice.outstanding = amount;
    invoice.due_ts = due_ts;
    invoice.ubl_hash = ubl_hash;
    invoice.status = InvoiceStatus::Created;
    invoice.accepted_at = 0;
    invoice.bump = ctx.bumps.invoice;

    emit!(InvoiceCreated {
        cluster: invoice.cluster,
        invoice: invoice.key(),
        seller: invoice.seller,
        debtor: invoice.debtor,
        inv_key,
        amount,
        due_ts,
        ubl_hash,
    });
    Ok(())
}
