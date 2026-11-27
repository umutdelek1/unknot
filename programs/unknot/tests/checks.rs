//! Checks of instructions 1-7 outside the attack matrix.

mod common;

use anchor_lang::solana_program::system_program;
use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;
use unknot::{constants::CENT, errors::UnknotError, state::RoundState};

#[test]
fn test_duplicate_vat_rejected() {
    let mut f = Fixture::with_members();
    let first = &f.members[0];
    let (admin, ops) = (Keypair::new(), Keypair::new());
    let ix = ix(
        unknot::accounts::AddMember {
            operator: f.operator.pubkey(),
            admin: admin.pubkey(),
            payer: f.payer.pubkey(),
            cluster: f.cluster,
            member: first.address,
            system_program: system_program::ID,
        },
        unknot::instruction::AddMember {
            vat_hash: first.vat_hash,
            name: padded::<32>("Impostor BV"),
            vat: padded::<16>(&first.vat),
            ops_key: ops.pubkey(),
            payout_owner: admin.pubkey(),
        },
    );
    let before = f.snapshot(&[first.address]);
    let op = f.operator.insecure_clone();
    assert_already_in_use(&f.send(&[ix], &[&op, &admin]));
    assert_eq!(f.snapshot(&[f.members[0].address]), before);
}

#[test]
fn test_vat_must_match_vat_hash() {
    let mut f = Fixture::with_members();
    let (admin, ops) = (Keypair::new(), Keypair::new());
    let vat_hash = sha256(&[b"BE0999999999"]);
    let ix = ix(
        unknot::accounts::AddMember {
            operator: f.operator.pubkey(),
            admin: admin.pubkey(),
            payer: f.payer.pubkey(),
            cluster: f.cluster,
            member: member_pda(&f.cluster, &vat_hash),
            system_program: system_program::ID,
        },
        unknot::instruction::AddMember {
            vat_hash,
            name: padded::<32>("Mismatch BV"),
            vat: padded::<16>("BE0888888888"),
            ops_key: ops.pubkey(),
            payout_owner: admin.pubkey(),
        },
    );
    let op = f.operator.insecure_clone();
    assert_unknot_error(&f.send(&[ix], &[&op, &admin]), UnknotError::InvalidAccount);
}

#[test]
fn test_add_member_requires_operator() {
    let mut f = Fixture::with_members();
    let intruder = Keypair::new();
    let (admin, ops) = (Keypair::new(), Keypair::new());
    let vat = "BE0777777777";
    let vat_hash = sha256(&[vat.as_bytes()]);
    let ix = ix(
        unknot::accounts::AddMember {
            operator: intruder.pubkey(),
            admin: admin.pubkey(),
            payer: f.payer.pubkey(),
            cluster: f.cluster,
            member: member_pda(&f.cluster, &vat_hash),
            system_program: system_program::ID,
        },
        unknot::instruction::AddMember {
            vat_hash,
            name: padded::<32>("Intruder BV"),
            vat: padded::<16>(vat),
            ops_key: ops.pubkey(),
            payout_owner: admin.pubkey(),
        },
    );
    assert_unknot_error(
        &f.send(&[ix], &[&intruder, &admin]),
        UnknotError::Unauthorized,
    );
}

#[test]
fn test_init_cluster_checks() {
    let mut f = Fixture::bare();
    let op = f.operator.insecure_clone();

    let ix = f.init_cluster_ix(f.mint, system_program::ID, ELIGIBILITY_DELAY, MIN_WINDOW);
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::InvalidTokenProgram);

    let ix = f.init_cluster_ix(
        f.mint,
        anchor_spl::token_2022::ID,
        ELIGIBILITY_DELAY,
        MIN_WINDOW,
    );
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::InvalidTokenProgram);

    // A token account is owned by the token program but is not a mint.
    let not_a_mint = f.fund_ops_raw();
    let ix = f.init_cluster_ix(
        not_a_mint,
        anchor_spl::token::ID,
        ELIGIBILITY_DELAY,
        MIN_WINDOW,
    );
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::UnsupportedMint);

    let ix = f.init_cluster_ix(
        f.mint,
        anchor_spl::token::ID,
        ELIGIBILITY_DELAY - 1,
        MIN_WINDOW,
    );
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::WindowTooShort);
    let ix = f.init_cluster_ix(f.mint, anchor_spl::token::ID, ELIGIBILITY_DELAY, 0);
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::WindowTooShort);

    assert!(
        f.svm.get_account(&f.cluster).is_none(),
        "nothing was created"
    );
    f.init_cluster().assert_success();
}

#[test]
fn test_accept_by_non_debtor_rejected() {
    let mut f = Fixture::with_members();
    f.load_demo_invoices();
    f.create_invoice(0).assert_success();
    let inv = f.invoices[0].address;
    let (seller, debtor) = (f.invoices[0].seller, f.invoices[0].debtor);
    let other = (0..5).find(|m| *m != seller && *m != debtor).unwrap();
    let before = f.snapshot(&[inv]);

    // The seller accepts its own invoice.
    let s = &f.members[seller];
    let ix = f.accept_invoice_ix(inv, s.address, s.ops.pubkey());
    let ops = s.ops.insecure_clone();
    assert_unknot_error(&f.send(&[ix], &[&ops]), UnknotError::NotDebtor);

    // A third member accepts it.
    let o = &f.members[other];
    let ix = f.accept_invoice_ix(inv, o.address, o.ops.pubkey());
    let ops = o.ops.insecure_clone();
    assert_unknot_error(&f.send(&[ix], &[&ops]), UnknotError::NotDebtor);

    // Someone signs for the debtor's Member account without its ops key.
    let stranger = Keypair::new();
    let ix = f.accept_invoice_ix(inv, f.members[debtor].address, stranger.pubkey());
    assert_unknot_error(&f.send(&[ix], &[&stranger]), UnknotError::NotDebtor);

    assert_eq!(f.snapshot(&[inv]), before);
    f.accept_invoice(0).assert_success();
    // Accepting twice is not allowed.
    assert_unknot_error(&f.accept_invoice(0), UnknotError::InvalidInvoiceStatus);
}

#[test]
fn test_round_already_active() {
    let mut f = Fixture::with_accepted_invoices();
    f.open_round(1).assert_success();
    let watch = [f.cluster, f.round(1)];
    let before = f.snapshot(&watch);

    assert_unknot_error(&f.open_round(2), UnknotError::RoundAlreadyActive);
    assert_eq!(f.snapshot(&watch), before);
    assert!(f.svm.get_account(&f.round(2)).is_none());
}

#[test]
fn test_open_round_checks() {
    let mut f = Fixture::with_accepted_invoices();
    let op = f.operator.insecure_clone();

    let ix = f.open_round_ix_with(1, MIN_WINDOW - 1, SETTLE_WINDOW);
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::WindowTooShort);
    let ix = f.open_round_ix_with(1, FUNDING_WINDOW, MIN_WINDOW - 1);
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::WindowTooShort);

    // Only the cluster's operator opens rounds.
    let intruder = Keypair::new();
    let mut ix = f.open_round_ix(1);
    ix.accounts[0].pubkey = intruder.pubkey();
    assert_unknot_error(&f.send(&[ix], &[&intruder]), UnknotError::Unauthorized);

    // Fake token program and wrong mint.
    let mut ix = f.open_round_ix(1);
    ix.accounts[5].pubkey = anchor_spl::token_2022::ID;
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::InvalidTokenProgram);
    let other_mint = f.other_mint();
    let mut ix = f.open_round_ix(1);
    ix.accounts[4].pubkey = other_mint;
    assert_unknot_error(&f.send(&[ix], &[&op]), UnknotError::UnsupportedMint);

    assert_eq!(f.cluster_account().round_counter, 0);
    f.open_round(1).assert_success();
}

#[test]
fn test_deposit_after_deadline_rejected() {
    let mut f = Fixture::with_accepted_invoices();
    f.open_round(1).assert_success();
    f.deposit(1, 0, 0).assert_success();
    f.fund_ops(4, 1_000 * EUR);

    // now == funding_deadline: deposits are closed.
    f.warp(FUNDING_WINDOW);
    let watch = [f.round(1), f.vault(1)];
    let before = f.snapshot(&watch);
    assert_unknot_error(&f.deposit(1, 1, 0), UnknotError::DeadlinePassed);
    assert_unknot_error(&f.deposit(1, 4, 1_000 * EUR), UnknotError::DeadlinePassed);
    assert_eq!(f.snapshot(&watch), before);
    assert!(f
        .svm
        .get_account(&member_round_pda(&f.round(1), &f.members[1].address))
        .is_none());
}

#[test]
fn test_deposit_checks() {
    let mut f = Fixture::with_accepted_invoices();
    f.open_round(1).assert_success();

    // amount > 0 without a source token account.
    let ix = f.deposit_ix(1, 0, 1_000 * EUR, None);
    let ops = f.members[0].ops.insecure_clone();
    assert_unknot_error(&f.send(&[ix], &[&ops]), UnknotError::InvalidAccount);

    // Another member's ops key cannot deposit for M.
    let ix = f.deposit_ix(1, 0, 0, None);
    let wrong = f.members[1].ops.insecure_clone();
    let mut ix = ix;
    ix.accounts[0].pubkey = wrong.pubkey();
    assert_unknot_error(&f.send(&[ix], &[&wrong]), UnknotError::Unauthorized);

    // A vault that is not the round's ATA.
    let other = f.fund_ops(1, 1);
    let mut ix = f.deposit_ix(1, 0, 0, None);
    ix.accounts[6].pubkey = other;
    assert_unknot_error(&f.send(&[ix], &[&ops]), UnknotError::BadVault);
}

/// Lamports sent in advance to the round PDA and to its vault address do not
/// block open_round (Anchor 1.2.2 uses CreateAccountAllowPrefund, SIMD-0312).
#[test]
fn test_prefunded_round_pda_ok() {
    let mut f = Fixture::with_accepted_invoices();
    let (round, vault) = (f.round(1), f.vault(1));
    f.svm.airdrop(&round, 1_000_000).unwrap();
    f.svm.airdrop(&vault, 1_000_000).unwrap();
    f.open_round(1).assert_success();
    assert_eq!(f.round_account(1).id, 1);
    assert_eq!(f.token_balance(&vault), 0);
}

/// settle_round only inside [funding_deadline, settle_deadline) and only once
/// (plan 1.4 step 1). Settling unlocks the cluster for the next round.
#[test]
fn test_settle_window_and_phase() {
    let mut f = Fixture::with_accepted_invoices();
    f.warp(ELIGIBILITY_DELAY);
    f.open_round(1).assert_success();
    for m in 0..5 {
        f.deposit(1, m, 0).assert_success();
    }
    let r = f.round_account(1);
    let args = f.settle_args(1, &f.demo_fills("round1"));

    set_clock(&mut f.svm, r.funding_deadline - 1);
    f.assert_settle_rejected(1, &args, UnknotError::DeadlineNotReached);
    set_clock(&mut f.svm, r.settle_deadline);
    f.assert_settle_rejected(1, &args, UnknotError::DeadlinePassed);

    // The last second of the window.
    set_clock(&mut f.svm, r.settle_deadline - 1);
    f.settle(1, &args).assert_success();
    assert_eq!(f.round_account(1).state, RoundState::Settled);
    f.assert_settle_rejected(1, &args, UnknotError::WrongPhase);

    assert_eq!(f.cluster_account().active_round, 0);
    f.open_round(2).assert_success();
}

/// Counts and the hand validation of remaining accounts (plan 1.4 steps 2-4,
/// 1.5, P3, P9). Every bad variant fails with its error and changes nothing;
/// the honest settlement goes through at the end.
#[test]
fn test_settle_account_checks() {
    let mut f = Fixture::with_accepted_invoices();
    let (other_cluster, _) = f.other_cluster();
    let pending = f.add_invoice(L, D, "PENDING-1", 3_000 * EUR, T0 - DAY); // never accepted
    f.warp(ELIGIBILITY_DELAY);
    f.ready_round(1, &demo_budgets("round1"));
    let solver = f.solver.insecure_clone();
    let honest = f.settle_args(1, &f.demo_fills("round1"));
    let (n_mr, n_inv) = (honest.member_rounds.len(), honest.invoices.len());
    assert_eq!((n_mr, n_inv), (5, 6));
    let first_mr = 3; // solver, cluster, round come first
    let first_inv = first_mr + n_mr;

    // Seven invoices.
    let mut fills = f.demo_fills("round1");
    fills.push(Fill {
        invoice: f.invoices[f.inv(D, L)].address,
        x: CENT,
    });
    let args = f.settle_args(1, &fills);
    f.assert_settle_rejected(1, &args, UnknotError::TooManyInvoices);

    // Fewer remaining accounts than legs.
    let mut args = honest.clone();
    args.member_rounds.clear();
    args.invoices.pop();
    f.assert_settle_rejected(1, &args, UnknotError::InvalidAccount);

    // More than 12 MemberRound accounts (counted before any is read).
    let mut args = honest.clone();
    args.member_rounds.extend([honest.member_rounds[0]; 8]);
    f.assert_settle_rejected(1, &args, UnknotError::InvalidAccount);

    // A read-only MemberRound, a read-only invoice (P9).
    for k in [first_mr, first_inv] {
        let mut ix = f.settle_ix(1, &honest);
        ix.accounts[k].is_writable = false;
        f.assert_rejected_unchanged(ix, &[&solver], UnknotError::InvalidAccount, &[]);
    }

    // Wrong owner (the vault: a token account; an empty system account) and wrong
    // discriminator (a Member account, the Round itself) in the MemberRound list;
    // a MemberRound in the invoice list.
    let mr_impostors = [
        f.vault(1),
        Keypair::new().pubkey(),
        f.members[M].address,
        f.round(1),
    ];
    for impostor in mr_impostors {
        let mut args = honest.clone();
        args.member_rounds[0] = impostor;
        f.assert_settle_rejected(1, &args, UnknotError::InvalidAccount);
    }
    let mut args = honest.clone();
    args.invoices[0] = honest.member_rounds[0];
    f.assert_settle_rejected(1, &args, UnknotError::InvalidAccount);

    // Descending order in either list.
    let mut args = honest.clone();
    args.member_rounds.reverse();
    let last = u8::try_from(n_mr - 1).unwrap();
    for leg in &mut args.legs {
        leg.debtor_mr = last - leg.debtor_mr;
        leg.seller_mr = last - leg.seller_mr;
    }
    f.assert_settle_rejected(1, &args, UnknotError::AccountsNotSorted);
    let mut args = honest.clone();
    args.invoices.reverse();
    args.legs.reverse();
    f.assert_settle_rejected(1, &args, UnknotError::AccountsNotSorted);

    // Leg indices: debtor and seller swapped, out of range, a third member.
    let mut args = honest.clone();
    let leg = &mut args.legs[0];
    std::mem::swap(&mut leg.debtor_mr, &mut leg.seller_mr);
    f.assert_settle_rejected(1, &args, UnknotError::MemberMismatch);
    let mut args = honest.clone();
    args.legs[0].debtor_mr = u8::try_from(n_mr).unwrap();
    f.assert_settle_rejected(1, &args, UnknotError::MemberMismatch);
    let mut args = honest.clone();
    let leg = args.legs[0];
    let third = (0..n_mr as u8)
        .find(|k| *k != leg.debtor_mr && *k != leg.seller_mr)
        .unwrap();
    args.legs[0].seller_mr = third;
    f.assert_settle_rejected(1, &args, UnknotError::MemberMismatch);

    // An invoice that was never accepted.
    let fills = [
        Fill {
            invoice: f.invoices[f.inv(L, D)].address,
            x: 3_000 * EUR,
        },
        Fill {
            invoice: f.invoices[pending].address,
            x: 3_000 * EUR,
        },
    ];
    let args = f.settle_args(1, &fills);
    f.assert_settle_rejected(1, &args, UnknotError::InvalidInvoiceStatus);

    // Another cluster in the cluster position.
    let mut ix = f.settle_ix(1, &honest);
    ix.accounts[1].pubkey = other_cluster;
    f.assert_rejected_unchanged(ix, &[&solver], UnknotError::WrongCluster, &[other_cluster]);

    f.settle(1, &honest).assert_success();
}
