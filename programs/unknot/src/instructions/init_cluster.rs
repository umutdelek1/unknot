use anchor_lang::prelude::*;
use anchor_spl::{token, token_2022};

use crate::{constants::*, errors::UnknotError, state::Cluster};

#[derive(Accounts)]
#[instruction(cluster_id: u64)]
pub struct InitCluster<'info> {
    pub operator: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + Cluster::INIT_SPACE,
        seeds = [CLUSTER_SEED, operator.key().as_ref(), &cluster_id.to_le_bytes()],
        bump,
    )]
    pub cluster: Account<'info, Cluster>,
    /// CHECK: validated in the handler (owned by `token_program`, plain mint without extensions).
    pub mint: UncheckedAccount<'info>,
    /// CHECK: must be SPL Token or Token-2022; validated in the handler.
    pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<InitCluster>,
    _cluster_id: u64,
    eligibility_delay_s: i64,
    min_window_s: i64,
) -> Result<()> {
    let token_program = ctx.accounts.token_program.key();
    require!(
        token_program == token::ID || token_program == token_2022::ID,
        UnknotError::InvalidTokenProgram
    );
    let mint = &ctx.accounts.mint;
    require_keys_eq!(*mint.owner, token_program, UnknotError::InvalidTokenProgram);
    // A mint without extensions is exactly MINT_LEN bytes for both token programs;
    // Token-2022 mints with extensions are longer and are rejected.
    {
        let data = mint.try_borrow_data()?;
        require!(
            data.len() == MINT_LEN && data.get(MINT_IS_INITIALIZED_OFFSET) == Some(&1),
            UnknotError::UnsupportedMint
        );
    }
    require!(
        eligibility_delay_s >= MIN_ELIGIBILITY_DELAY && min_window_s > 0,
        UnknotError::WindowTooShort
    );

    let cluster = &mut ctx.accounts.cluster;
    cluster.operator = ctx.accounts.operator.key();
    cluster.mint = mint.key();
    cluster.token_program = token_program;
    cluster.eligibility_delay_s = eligibility_delay_s;
    cluster.min_window_s = min_window_s;
    cluster.round_counter = 0;
    cluster.active_round = 0;
    cluster.bump = ctx.bumps.cluster;
    Ok(())
}
