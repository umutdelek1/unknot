//! set_ops_key (docs/SPEC.md, Talimatlar #12, Should; plan section 1.3): the
//! member's admin key replaces a stolen or lost ops key. From then on the old
//! key can no longer create or accept invoices or deposit for the member.

use anchor_lang::prelude::*;

use crate::{
    errors::UnknotError,
    state::{Member, MemberStatus},
};

#[derive(Accounts)]
pub struct SetOpsKey<'info> {
    pub admin: Signer<'info>,
    #[account(
        mut,
        constraint = member.admin == admin.key() @ UnknotError::Unauthorized,
        constraint = member.status == MemberStatus::Active @ UnknotError::MemberNotActive,
    )]
    pub member: Account<'info, Member>,
}

pub fn handler(ctx: Context<SetOpsKey>, new_ops_key: Pubkey) -> Result<()> {
    ctx.accounts.member.ops_key = new_ops_key;
    Ok(())
}
