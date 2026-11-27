use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::get_associated_token_address_with_program_id,
    token_interface::{transfer_checked, TransferChecked},
};

use crate::{
    constants::*,
    errors::UnknotError,
    events::BudgetDeposited,
    instructions::vault::{mint_decimals, vault_balance},
    state::{Cluster, Member, MemberRound, MemberStatus, Round, RoundState},
};

#[derive(Accounts)]
pub struct DepositBudget<'info> {
    pub ops: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, constraint = round.state == RoundState::Funding @ UnknotError::WrongPhase)]
    pub round: Account<'info, Round>,
    #[account(address = round.cluster @ UnknotError::WrongCluster)]
    pub cluster: Account<'info, Cluster>,
    #[account(
        constraint = member.cluster == round.cluster @ UnknotError::WrongCluster,
        constraint = member.status == MemberStatus::Active @ UnknotError::MemberNotActive,
        constraint = member.ops_key == ops.key() @ UnknotError::Unauthorized,
    )]
    pub member: Account<'info, Member>,
    /// Opened by the first deposit of this member in this round; topping up is allowed.
    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + MemberRound::INIT_SPACE,
        seeds = [MEMBER_ROUND_SEED, round.key().as_ref(), member.key().as_ref()],
        bump,
    )]
    pub member_round: Account<'info, MemberRound>,
    /// CHECK: must be ATA(round, cluster.mint, cluster.token_program); its owner and
    /// mint are verified when the balance is read.
    #[account(
        mut,
        address = get_associated_token_address_with_program_id(
            &round.key(), &cluster.mint, &cluster.token_program
        ) @ UnknotError::BadVault,
    )]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: token account of `ops`; required only when amount > 0. The token
    /// program checks its mint and that `ops` owns it.
    #[account(mut)]
    pub source: Option<UncheckedAccount<'info>>,
    /// CHECK: must be the cluster's mint.
    #[account(address = cluster.mint @ UnknotError::UnsupportedMint)]
    pub mint: UncheckedAccount<'info>,
    /// CHECK: must be the cluster's token program.
    #[account(address = cluster.token_program @ UnknotError::InvalidTokenProgram)]
    pub token_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<DepositBudget>, amount: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(
        now < ctx.accounts.round.funding_deadline,
        UnknotError::DeadlinePassed
    );

    let round_key = ctx.accounts.round.key();
    let member_key = ctx.accounts.member.key();
    let mr = &mut ctx.accounts.member_round;
    if mr.round == Pubkey::default() {
        mr.round = round_key;
        mr.member = member_key;
        mr.budget = 0;
        mr.net = 0;
        mr.claimed = false;
        mr.bump = ctx.bumps.member_round;
    } else {
        require_keys_eq!(mr.round, round_key, UnknotError::WrongRound);
        require_keys_eq!(mr.member, member_key, UnknotError::MemberMismatch);
    }

    let cluster = &ctx.accounts.cluster;
    let vault_info = ctx.accounts.vault.to_account_info();
    let mut increase = 0u64;
    if amount > 0 {
        let source = ctx
            .accounts
            .source
            .as_ref()
            .ok_or(UnknotError::InvalidAccount)?;
        let before = vault_balance(
            &vault_info,
            &cluster.token_program,
            &cluster.mint,
            &round_key,
        )?;
        let decimals = mint_decimals(&ctx.accounts.mint.to_account_info())?;
        transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TransferChecked {
                    from: source.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: vault_info.clone(),
                    authority: ctx.accounts.ops.to_account_info(),
                },
            ),
            amount,
            decimals,
        )?;
        let after = vault_balance(
            &vault_info,
            &cluster.token_program,
            &cluster.mint,
            &round_key,
        )?;
        // The budget is what actually arrived in the vault.
        increase = after.checked_sub(before).ok_or(UnknotError::MathOverflow)?;
    } else {
        vault_balance(
            &vault_info,
            &cluster.token_program,
            &cluster.mint,
            &round_key,
        )?;
    }

    let mr = &mut ctx.accounts.member_round;
    mr.budget = mr
        .budget
        .checked_add(increase)
        .ok_or(UnknotError::MathOverflow)?;
    let budget = mr.budget;
    let round = &mut ctx.accounts.round;
    round.total_budget = round
        .total_budget
        .checked_add(increase)
        .ok_or(UnknotError::MathOverflow)?;

    emit!(BudgetDeposited {
        round: round_key,
        member: member_key,
        amount: increase,
        budget,
    });
    Ok(())
}
