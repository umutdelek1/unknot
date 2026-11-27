//! Checks of instructions 1-6 outside the attack matrix.

mod common;

use anchor_lang::solana_program::system_program;
use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;
use unknot::errors::UnknotError;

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
