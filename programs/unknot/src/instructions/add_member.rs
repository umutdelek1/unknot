use anchor_lang::prelude::*;

use crate::{
    constants::*,
    errors::UnknotError,
    events::MemberAdded,
    state::{Cluster, Member, MemberStatus},
};

#[derive(Accounts)]
#[instruction(vat_hash: [u8; 32])]
pub struct AddMember<'info> {
    pub operator: Signer<'info>,
    /// The member's admin key co-signs its registration.
    pub admin: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(has_one = operator @ UnknotError::Unauthorized)]
    pub cluster: Account<'info, Cluster>,
    /// A second registration of the same VAT hash fails with the System Program's
    /// "already in use" error.
    #[account(
        init,
        payer = payer,
        space = 8 + Member::INIT_SPACE,
        seeds = [MEMBER_SEED, cluster.key().as_ref(), vat_hash.as_ref()],
        bump,
    )]
    pub member: Account<'info, Member>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<AddMember>,
    vat_hash: [u8; 32],
    name: [u8; 32],
    vat: [u8; 16],
    ops_key: Pubkey,
    payout_owner: Pubkey,
) -> Result<()> {
    // The displayed VAT number must be the one the member's address is derived from.
    let vat_len = vat.iter().rposition(|b| *b != 0).map_or(0, |i| i.saturating_add(1));
    let vat_trimmed = vat.get(..vat_len).ok_or(UnknotError::InvalidAccount)?;
    require!(
        vat_len > 0 && solana_sha256_hasher::hash(vat_trimmed).to_bytes() == vat_hash,
        UnknotError::InvalidAccount
    );

    let member = &mut ctx.accounts.member;
    member.cluster = ctx.accounts.cluster.key();
    member.vat_hash = vat_hash;
    member.name = name;
    member.vat = vat;
    member.admin = ctx.accounts.admin.key();
    member.ops_key = ops_key;
    member.payout_owner = payout_owner;
    member.status = MemberStatus::Active;
    member.bump = ctx.bumps.member;

    emit!(MemberAdded {
        cluster: member.cluster,
        member: member.key(),
        vat_hash,
        name,
        vat,
        admin: member.admin,
        ops_key,
        payout_owner,
    });
    Ok(())
}
