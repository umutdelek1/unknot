use anchor_lang::prelude::*;
use anchor_spl::associated_token::{
    self, get_associated_token_address_with_program_id, AssociatedToken,
};

use crate::{
    constants::*,
    errors::UnknotError,
    instructions::vault::vault_balance,
    state::{Cluster, Round, RoundState},
};

#[derive(Accounts)]
pub struct OpenRound<'info> {
    pub operator: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        has_one = operator @ UnknotError::Unauthorized,
        constraint = cluster.active_round == 0 @ UnknotError::RoundAlreadyActive,
    )]
    pub cluster: Account<'info, Cluster>,
    /// round_id = ++round_counter; the caller cannot choose it.
    #[account(
        init,
        payer = payer,
        space = 8 + Round::INIT_SPACE,
        seeds = [ROUND_SEED, cluster.key().as_ref(), &cluster.round_counter.saturating_add(1).to_le_bytes()],
        bump,
    )]
    pub round: Account<'info, Round>,
    /// CHECK: must be the cluster's mint.
    #[account(address = cluster.mint @ UnknotError::UnsupportedMint)]
    pub mint: UncheckedAccount<'info>,
    /// CHECK: must be the cluster's token program.
    #[account(address = cluster.token_program @ UnknotError::InvalidTokenProgram)]
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: ATA(round, mint, token_program). Created idempotently in the handler
    /// after the checks above, then its owner and mint are verified, so a vault
    /// created in advance by anyone cannot block the round.
    #[account(
        mut,
        address = get_associated_token_address_with_program_id(
            &round.key(), &cluster.mint, &cluster.token_program
        ) @ UnknotError::BadVault,
    )]
    pub vault: UncheckedAccount<'info>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<OpenRound>,
    solver: Pubkey,
    funding_window_s: i64,
    settle_window_s: i64,
) -> Result<()> {
    let min_window = ctx.accounts.cluster.min_window_s;
    require!(
        funding_window_s >= min_window && settle_window_s >= min_window,
        UnknotError::WindowTooShort
    );
    let now = Clock::get()?.unix_timestamp;
    let funding_deadline = now
        .checked_add(funding_window_s)
        .ok_or(UnknotError::MathOverflow)?;
    let settle_deadline = funding_deadline
        .checked_add(settle_window_s)
        .ok_or(UnknotError::MathOverflow)?;
    require!(
        settle_deadline > funding_deadline,
        UnknotError::WindowTooShort
    );

    let cluster = &mut ctx.accounts.cluster;
    let id = cluster
        .round_counter
        .checked_add(1)
        .ok_or(UnknotError::MathOverflow)?;
    cluster.round_counter = id;
    cluster.active_round = id;

    let round = &mut ctx.accounts.round;
    round.cluster = cluster.key();
    round.id = id;
    round.state = RoundState::Funding;
    round.solver = solver;
    round.cutoff_ts = now;
    round.funding_deadline = funding_deadline;
    round.settle_deadline = settle_deadline;
    round.total_budget = 0;
    round.total_x = 0;
    round.bump = ctx.bumps.round;

    associated_token::create_idempotent(CpiContext::new(
        ctx.accounts.associated_token_program.key(),
        associated_token::Create {
            payer: ctx.accounts.payer.to_account_info(),
            associated_token: ctx.accounts.vault.to_account_info(),
            authority: round.to_account_info(),
            mint: ctx.accounts.mint.to_account_info(),
            system_program: ctx.accounts.system_program.to_account_info(),
            token_program: ctx.accounts.token_program.to_account_info(),
        },
    ))?;
    vault_balance(
        &ctx.accounts.vault.to_account_info(),
        &cluster.token_program,
        &cluster.mint,
        &round.key(),
    )?;
    Ok(())
}
