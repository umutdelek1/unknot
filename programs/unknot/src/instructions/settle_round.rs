//! settle_round (docs/SPEC.md, Talimatlar #7; plan sections 1.3-1.5): the round's
//! solver closes the round in one transaction.
//!
//! remaining_accounts = [MemberRound..., Invoice...]: `legs.len()` invoices at the
//! end, the MemberRound accounts before them, each list in strictly ascending
//! address order (raw bytes, `Pubkey: Ord`). `legs[i]` belongs to the i-th
//! invoice; its indices point into the MemberRound list. This is the shape
//! `toSettleArgs` in packages/solver produces.
//!
//! Anchor does not validate remaining accounts, so each one is checked here by
//! hand: owner, discriminator, writability, order and back-reference. Every
//! account is deserialized once and written once: the strict order rules out a
//! repeat inside a list, and the discriminators rule out one account in both
//! lists or in a list and a named field. A rejected settlement changes nothing.

use anchor_lang::prelude::*;

use crate::{
    constants::*,
    errors::UnknotError,
    events::{RoundSettled, SettledInvoice},
    state::{Cluster, Invoice, InvoiceStatus, MemberRound, Round, RoundState},
};

/// One invoice of the settlement: `x` moves from the debtor's MemberRound to the
/// seller's. `debtor_mr` and `seller_mr` index the MemberRound part of
/// remaining_accounts (same as `SettleLeg` in packages/solver).
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Leg {
    pub debtor_mr: u8,
    pub seller_mr: u8,
    /// 6-decimal base units, > 0, cent multiple, <= the invoice's outstanding amount.
    pub x: u64,
}

#[derive(Accounts)]
pub struct SettleRound<'info> {
    #[account(address = round.solver @ UnknotError::NotSolver)]
    pub solver: Signer<'info>,
    #[account(mut, address = round.cluster @ UnknotError::WrongCluster)]
    pub cluster: Account<'info, Cluster>,
    #[account(mut)]
    pub round: Account<'info, Round>,
}

/// Checks in the order of plan section 1.4; the order decides which error a
/// bad settlement gets, and the tests rely on it.
pub fn handler<'info>(ctx: Context<'info, SettleRound<'info>>, legs: Vec<Leg>) -> Result<()> {
    let program_id = ctx.program_id;
    let round_key = ctx.accounts.round.key();
    let round = &ctx.accounts.round;
    let cluster = &ctx.accounts.cluster;

    // 1. Phase and time.
    let now = Clock::get()?.unix_timestamp;
    require!(round.state == RoundState::Funding, UnknotError::WrongPhase);
    require!(
        now >= round.funding_deadline,
        UnknotError::DeadlineNotReached
    );
    require!(now < round.settle_deadline, UnknotError::DeadlinePassed);
    require!(cluster.active_round == round.id, UnknotError::WrongRound);
    let cutoff = round.cutoff_ts;
    let delay = cluster.eligibility_delay_s;
    let round_cluster = round.cluster;

    // 2. Counts.
    let n_inv = legs.len();
    require!(n_inv <= MAX_INVOICES, UnknotError::TooManyInvoices);
    let remaining = ctx.remaining_accounts;
    let n_mr = remaining
        .len()
        .checked_sub(n_inv)
        .ok_or(UnknotError::InvalidAccount)?;
    require!(n_mr <= MAX_MEMBER_ROUNDS, UnknotError::InvalidAccount);
    let (mr_infos, inv_infos) = remaining.split_at(n_mr);

    // 3. MemberRound accounts.
    let mut mrs: Vec<Account<'info, MemberRound>> = Vec::with_capacity(n_mr);
    let mut prev: Option<&Pubkey> = None;
    for info in mr_infos {
        let mr = load_writable::<MemberRound>(info, program_id)?;
        require_ascending(&mut prev, info.key)?;
        require_keys_eq!(mr.round, round_key, UnknotError::WrongRound);
        mrs.push(mr);
    }

    // 4. Invoices, one per leg.
    let mut invoices: Vec<Account<'info, Invoice>> = Vec::with_capacity(n_inv);
    let mut prev: Option<&Pubkey> = None;
    for (info, leg) in inv_infos.iter().zip(legs.iter()) {
        let inv = load_writable::<Invoice>(info, program_id)?;
        require_ascending(&mut prev, info.key)?;
        require_keys_eq!(inv.cluster, round_cluster, UnknotError::WrongCluster);
        require!(
            inv.status == InvoiceStatus::Accepted,
            UnknotError::InvalidInvoiceStatus
        );
        let eligible_at = inv
            .accepted_at
            .checked_add(delay)
            .ok_or(UnknotError::MathOverflow)?;
        require!(eligible_at <= cutoff, UnknotError::NotYetEligible);
        require!(inv.due_ts <= cutoff, UnknotError::NotDue);
        require!(
            leg.x > 0 && leg.x % CENT == 0,
            UnknotError::NotCentMultiple
        );
        require!(leg.x <= inv.outstanding, UnknotError::ExceedsOutstanding);
        let debtor = mrs
            .get(usize::from(leg.debtor_mr))
            .ok_or(UnknotError::MemberMismatch)?;
        let seller = mrs
            .get(usize::from(leg.seller_mr))
            .ok_or(UnknotError::MemberMismatch)?;
        require!(
            debtor.member == inv.debtor && seller.member == inv.seller,
            UnknotError::MemberMismatch
        );
        invoices.push(inv);
    }

    // 5. Net changes in memory (i128), then the budget limit and the zero sum.
    let mut delta = [0i128; MAX_MEMBER_ROUNDS];
    let mut total_x: u64 = 0;
    for leg in &legs {
        let x = i128::from(leg.x);
        let d = delta
            .get_mut(usize::from(leg.debtor_mr))
            .ok_or(UnknotError::MemberMismatch)?;
        *d = d.checked_sub(x).ok_or(UnknotError::MathOverflow)?;
        let s = delta
            .get_mut(usize::from(leg.seller_mr))
            .ok_or(UnknotError::MemberMismatch)?;
        *s = s.checked_add(x).ok_or(UnknotError::MathOverflow)?;
        total_x = total_x
            .checked_add(leg.x)
            .ok_or(UnknotError::MathOverflow)?;
    }
    let mut sum: i128 = 0;
    for (mr, d) in mrs.iter().zip(delta.iter()) {
        let net = mr.net.checked_add(*d).ok_or(UnknotError::MathOverflow)?;
        let floor = i128::from(mr.budget)
            .checked_neg()
            .ok_or(UnknotError::MathOverflow)?;
        require!(net >= floor, UnknotError::BudgetDeficit);
        sum = sum.checked_add(*d).ok_or(UnknotError::MathOverflow)?;
    }
    require!(sum == 0, UnknotError::NonZeroNetSum);

    // 6. Writes: each account exactly once.
    let mut settled = Vec::with_capacity(n_inv);
    for (inv, leg) in invoices.iter_mut().zip(legs.iter()) {
        let prev_outstanding = inv.outstanding;
        inv.outstanding = prev_outstanding
            .checked_sub(leg.x)
            .ok_or(UnknotError::MathOverflow)?;
        inv.exit(program_id)?;
        settled.push(SettledInvoice {
            invoice: inv.key(),
            x: leg.x,
            prev_outstanding,
        });
    }
    for (mr, d) in mrs.iter_mut().zip(delta.iter()) {
        mr.net = mr.net.checked_add(*d).ok_or(UnknotError::MathOverflow)?;
        mr.exit(program_id)?;
    }
    let round = &mut ctx.accounts.round;
    round.state = RoundState::Settled;
    round.total_x = total_x;
    ctx.accounts.cluster.active_round = 0;

    emit!(RoundSettled {
        round: round_key,
        invoices: settled,
        total_x,
    });
    Ok(())
}

/// Owner, writability and discriminator are checked by hand, so a wrong account
/// fails with InvalidAccount instead of an Anchor error; then it is deserialized.
/// Only this program can create an account with its discriminator, and only at
/// its own PDA, so no address derivation is needed here.
fn load_writable<'info, T>(
    info: &'info AccountInfo<'info>,
    program_id: &Pubkey,
) -> Result<Account<'info, T>>
where
    T: AccountSerialize + AccountDeserialize + Owner + Discriminator + Clone,
{
    require!(
        info.owner == program_id && info.is_writable,
        UnknotError::InvalidAccount
    );
    {
        let data = info.try_borrow_data()?;
        require!(
            data.get(..T::DISCRIMINATOR.len()) == Some(T::DISCRIMINATOR),
            UnknotError::InvalidAccount
        );
    }
    Account::try_from(info).map_err(|_| error!(UnknotError::InvalidAccount))
}

/// Strictly ascending raw-byte order, so the same account cannot appear twice.
fn require_ascending<'a>(prev: &mut Option<&'a Pubkey>, key: &'a Pubkey) -> Result<()> {
    if let Some(p) = *prev {
        require!(key > p, UnknotError::AccountsNotSorted);
    }
    *prev = Some(key);
    Ok(())
}
