//! claim (docs/SPEC.md, Talimatlar #8; plan sections 1.3 and 4.3): anyone pays
//! out a member's share of a closed round, but only to
//! ATA(member.payout_owner, cluster.mint, cluster.token_program).
//!
//! `destination` is the first field, so its address check is the first
//! constraint Anchor runs (constraints run in field order, after every account
//! is deserialized).

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::{self, get_associated_token_address_with_program_id, AssociatedToken},
    token_interface::{transfer_checked, TransferChecked},
};

use crate::{
    constants::*,
    errors::UnknotError,
    events::Claimed,
    instructions::vault::{mint_decimals, vault_balance},
    state::{Cluster, Member, MemberRound, Round, RoundState},
};

#[derive(Accounts)]
pub struct Claim<'info> {
    /// CHECK: the member's payout account; checked first. Created idempotently
    /// (the payer funds it) only when the amount is above zero.
    #[account(
        mut,
        address = get_associated_token_address_with_program_id(
            &member.payout_owner, &cluster.mint, &cluster.token_program
        ) @ UnknotError::WrongPayoutAccount,
    )]
    pub destination: UncheckedAccount<'info>,
    #[account(constraint = member.cluster == round.cluster @ UnknotError::WrongCluster)]
    pub member: Account<'info, Member>,
    /// CHECK: owner of `destination`, needed to create the ATA.
    #[account(address = member.payout_owner @ UnknotError::WrongPayoutAccount)]
    pub payout_owner: UncheckedAccount<'info>,
    #[account(address = round.cluster @ UnknotError::WrongCluster)]
    pub cluster: Account<'info, Cluster>,
    /// Signs the vault transfer as a PDA; its data does not change.
    #[account(
        constraint = round.state == RoundState::Settled
            || round.state == RoundState::Aborted @ UnknotError::WrongPhase,
    )]
    pub round: Account<'info, Round>,
    #[account(
        mut,
        seeds = [MEMBER_ROUND_SEED, round.key().as_ref(), member.key().as_ref()],
        bump = member_round.bump,
        constraint = !member_round.claimed @ UnknotError::AlreadyClaimed,
    )]
    pub member_round: Account<'info, MemberRound>,
    /// CHECK: must be ATA(round, cluster.mint, cluster.token_program); owner and
    /// mint are verified before a transfer.
    #[account(
        mut,
        address = get_associated_token_address_with_program_id(
            &round.key(), &cluster.mint, &cluster.token_program
        ) @ UnknotError::BadVault,
    )]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: must be the cluster's mint.
    #[account(address = cluster.mint @ UnknotError::UnsupportedMint)]
    pub mint: UncheckedAccount<'info>,
    /// CHECK: must be the cluster's token program.
    #[account(address = cluster.token_program @ UnknotError::InvalidTokenProgram)]
    pub token_program: UncheckedAccount<'info>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<Claim>) -> Result<()> {
    let round = &ctx.accounts.round;
    let mr = &ctx.accounts.member_round;
    let amount: u64 = match round.state {
        // Σnet = 0 and net ≥ −budget hold after settle_round, so the claims of a
        // settled round add up to its total budget.
        RoundState::Settled => {
            let total = i128::from(mr.budget)
                .checked_add(mr.net)
                .ok_or(UnknotError::MathOverflow)?;
            u64::try_from(total).map_err(|_| UnknotError::MathOverflow)?
        }
        RoundState::Aborted => mr.budget,
        RoundState::Funding => return err!(UnknotError::WrongPhase),
    };

    let round_key = round.key();
    let member_key = ctx.accounts.member.key();
    ctx.accounts.member_round.claimed = true;

    if amount > 0 {
        let cluster = &ctx.accounts.cluster;
        let vault_info = ctx.accounts.vault.to_account_info();
        vault_balance(
            &vault_info,
            &cluster.token_program,
            &cluster.mint,
            &round_key,
        )?;
        associated_token::create_idempotent(CpiContext::new(
            ctx.accounts.associated_token_program.key(),
            associated_token::Create {
                payer: ctx.accounts.payer.to_account_info(),
                associated_token: ctx.accounts.destination.to_account_info(),
                authority: ctx.accounts.payout_owner.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                system_program: ctx.accounts.system_program.to_account_info(),
                token_program: ctx.accounts.token_program.to_account_info(),
            },
        ))?;

        let decimals = mint_decimals(&ctx.accounts.mint.to_account_info())?;
        let round = &ctx.accounts.round;
        let cluster_key = round.cluster;
        let id = round.id.to_le_bytes();
        let bump = [round.bump];
        let seeds: [&[u8]; 4] = [ROUND_SEED, cluster_key.as_ref(), &id, &bump];
        let signer: &[&[&[u8]]] = &[&seeds];
        transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: vault_info,
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.destination.to_account_info(),
                    authority: ctx.accounts.round.to_account_info(),
                },
                signer,
            ),
            amount,
            decimals,
        )?;
    }

    emit!(Claimed {
        round: round_key,
        member: member_key,
        amount,
    });
    Ok(())
}
