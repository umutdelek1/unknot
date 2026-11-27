//! abort_round (docs/SPEC.md, Talimatlar #9; plan sections 1.3, 1.5 and S12):
//! a round still in Funding is aborted by the operator at any time, or by
//! anyone once its settle deadline has passed. Members then claim their
//! budgets back. Settled and Aborted are final.

use anchor_lang::prelude::*;

use crate::{
    errors::UnknotError,
    events::RoundAborted,
    state::{Cluster, Round, RoundState},
};

#[derive(Accounts)]
pub struct AbortRound<'info> {
    pub caller: Signer<'info>,
    #[account(mut, address = round.cluster @ UnknotError::WrongCluster)]
    pub cluster: Account<'info, Cluster>,
    #[account(mut, constraint = round.state == RoundState::Funding @ UnknotError::WrongPhase)]
    pub round: Account<'info, Round>,
}

pub fn handler(ctx: Context<AbortRound>) -> Result<()> {
    let cluster = &ctx.accounts.cluster;
    let round = &ctx.accounts.round;
    if ctx.accounts.caller.key() != cluster.operator {
        let now = Clock::get()?.unix_timestamp;
        require!(
            now >= round.settle_deadline,
            UnknotError::DeadlineNotReached
        );
    }
    // Only one round per cluster is in Funding, and it is the active one.
    require!(cluster.active_round == round.id, UnknotError::WrongRound);

    let round_key = round.key();
    ctx.accounts.round.state = RoundState::Aborted;
    ctx.accounts.cluster.active_round = 0;

    emit!(RoundAborted { round: round_key });
    Ok(())
}
