//! Checks of instructions 1-12 outside the attack matrix.

mod common;

use anchor_lang::{prelude::Pubkey, solana_program::system_program};
use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;
use unknot::{
    constants::CENT,
    errors::UnknotError,
    events::{InvoiceReduced, RoundAborted},
    state::{InvoiceStatus, MemberRound, MemberStatus, RoundState},
};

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

/// Lamports sent in advance to a MemberRound PDA do not block deposit_budget:
/// init_if_needed uses CreateAccountAllowPrefund and the payer tops the account up
/// to rent exemption. The relayer accepts that instruction too (security review 1,
/// H-1; app/test/relay-attack-parsed.test.ts and the local-validator e2e test).
#[test]
fn test_prefunded_member_round_pda_ok() {
    let mut f = Fixture::with_members();
    f.open_round(1).assert_success();
    let mr = member_round_pda(&f.round(1), &f.members[L].address);
    f.svm.airdrop(&mr, 890_880).unwrap();
    f.fund_ops(L, 100 * EUR);
    f.deposit(1, L, 100 * EUR).assert_success();
    let account = f.member_round_account(1, L);
    assert_eq!(
        (account.round, account.member, account.budget),
        (f.round(1), f.members[L].address, 100 * EUR)
    );
    let space = 8 + <MemberRound as anchor_lang::Space>::INIT_SPACE;
    assert_eq!(
        f.svm.get_account(&mr).unwrap().lamports,
        f.svm.minimum_balance_for_rent_exemption(space)
    );
}

/// Plan 4.3 `test_sort_order_is_raw_bytes`: remaining accounts must ascend by
/// raw address bytes (`Pubkey` order, the same as `compareAddresses` in
/// @unknot/solver), not by base58 text. Base58 keeps numeric order only between
/// strings of the same length, so a 43-character address can sort after a
/// 44-character one as text while its bytes are smaller. Two invoices settled
/// against each other (M owes S1 and S1 owes M, cashless): the program accepts
/// them in byte order and refuses them in text order with AccountsNotSorted.
#[test]
fn test_sort_order_is_raw_bytes() {
    let mut f = Fixture::with_members();
    let cluster = f.cluster;
    let address = |seller: usize, k: usize, f: &Fixture| {
        let number = format!("SORT-{}-{k}", MEMBER_CODES[seller]);
        (number.clone(), invoice_pda(&cluster, &f.members[seller].address, &inv_key(&number, 2026)))
    };
    // PDAs depend on the (random) operator key, so search for a pair each run.
    let disagree = |a: &Pubkey, b: &Pubkey| (a.to_bytes() < b.to_bytes()) != (a.to_string() < b.to_string());
    let (mut to_s1, mut to_m) = (Vec::new(), Vec::new());
    let mut pair = None;
    for k in 0..4_000 {
        to_s1.push(address(S1, k, &f));
        to_m.push(address(M, k, &f));
        let found = to_s1.iter().find_map(|a| {
            to_m.iter().find(|b| disagree(&a.1, &b.1)).map(|b| (a.clone(), b.clone()))
        });
        if found.is_some() {
            pair = found;
            break;
        }
    }
    let ((a_number, a), (b_number, b)) = pair.expect("an address pair whose text and byte orders differ");
    assert_ne!(a.to_string().len(), b.to_string().len());

    let due = T0 - DAY;
    let ia = f.add_invoice(S1, M, &a_number, 1_000 * EUR, due);
    let ib = f.add_invoice(M, S1, &b_number, 1_000 * EUR, due);
    assert_eq!((f.invoices[ia].address, f.invoices[ib].address), (a, b));
    f.accept_invoice(ia).assert_success();
    f.accept_invoice(ib).assert_success();
    f.warp(ELIGIBILITY_DELAY);
    f.ready_round(1, &[0; 5]);

    let fills = [Fill { invoice: a, x: 400 * EUR }, Fill { invoice: b, x: 400 * EUR }];
    let bytes_order = f.settle_args(1, &fills);
    assert!(bytes_order.invoices[0].to_bytes() < bytes_order.invoices[1].to_bytes());
    // Text order is the reverse here: the same legs, invoices swapped.
    let text_order = SettleArgs {
        member_rounds: bytes_order.member_rounds.clone(),
        invoices: bytes_order.invoices.iter().rev().copied().collect(),
        legs: bytes_order.legs.iter().rev().copied().collect(),
    };
    assert!(text_order.invoices[0].to_string() < text_order.invoices[1].to_string());
    f.assert_settle_rejected(1, &text_order, UnknotError::AccountsNotSorted);

    f.settle(1, &bytes_order).assert_success();
    assert_eq!(f.round_account(1).total_x, 800 * EUR);
    assert_eq!(f.invoice_account(ia).outstanding, 600 * EUR);
    assert_eq!(f.invoice_account(ib).outstanding, 600 * EUR);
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

// ---- claim -------------------------------------------------------------------

/// No claim while the round is in Funding, before or after the funding deadline.
#[test]
fn test_claim_in_funding_rejected() {
    let mut f = Fixture::demo_round2_ready();
    assert_eq!(f.round_account(2).state, RoundState::Funding);
    for m in [M, L] {
        let ix = f.claim_ix(2, m, f.payout_ata(m));
        f.assert_rejected_unchanged(ix, &[], UnknotError::WrongPhase, &[]);
    }
    // Round 3 is still open for deposits: also no claim.
    let args = f.settle_args(2, &f.demo_fills("round2"));
    f.settle(2, &args).assert_success();
    f.open_round(3).assert_success();
    f.fund_ops(M, 100 * EUR);
    f.deposit(3, M, 100 * EUR).assert_success();
    let ix = f.claim_ix(3, M, f.payout_ata(M));
    f.assert_rejected_unchanged(ix, &[], UnknotError::WrongPhase, &[]);
}

/// A zero claim only sets `claimed`: no transfer and no payout account. In
/// cashless Round 1 every claim is 0; in Round 2, M's 8,500 budget is spent in
/// full (net −8,500), so its claim is 0 as well.
#[test]
fn test_zero_claim_needs_no_ata() {
    let mut f = Fixture::demo_round1_ready();
    let args = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &args).assert_success();
    for m in 0..5 {
        let r = f.claim(1, m);
        r.assert_success();
        let event = r.claimed().expect("Claimed event");
        assert_eq!(
            (event.round, event.member, event.amount),
            (f.round(1), f.members[m].address, 0)
        );
        assert!(f.member_round_account(1, m).claimed);
        assert!(
            f.svm.get_account(&f.payout_ata(m)).is_none(),
            "no payout account for a zero claim"
        );
    }
    assert_eq!(f.token_balance(&f.vault(1)), 0);

    let budgets = demo_budgets("round2");
    f.ready_round(2, &budgets);
    let args = f.settle_args(2, &f.demo_fills("round2"));
    f.settle(2, &args).assert_success();
    let vault = f.token_balance(&f.vault(2));
    f.claim(2, M).assert_success();
    assert!(f.member_round_account(2, M).claimed);
    assert!(f.svm.get_account(&f.payout_ata(M)).is_none());
    assert_eq!(f.token_balance(&f.vault(2)), vault);
}

/// Every named account of claim is checked against the cluster and round; a
/// wrong one fails with its SPEC name and changes nothing.
#[test]
fn test_claim_account_checks() {
    let mut f = Fixture::with_accepted_invoices();
    let (other_cluster, _) = f.other_cluster();
    f.warp(ELIGIBILITY_DELAY);
    f.ready_round(1, &demo_budgets("round1"));
    let args = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &args).assert_success();
    f.ready_round(2, &demo_budgets("round2"));
    let args = f.settle_args(2, &f.demo_fills("round2"));
    f.settle(2, &args).assert_success();
    let honest = f.claim_ix(2, L, f.payout_ata(L));
    // destination, member, payout_owner, cluster, round, member_round, vault,
    // mint, token_program, associated_token_program, payer, system_program
    let (cluster_k, round_k, vault_k, mint_k, token_k) = (3, 4, 6, 7, 8);

    let other_mint = f.other_mint();
    let stray = f.fund_ops_raw();
    let cases = [
        (mint_k, other_mint, UnknotError::UnsupportedMint),
        (token_k, anchor_spl::token_2022::ID, UnknotError::InvalidTokenProgram),
        (token_k, Keypair::new().pubkey(), UnknotError::InvalidTokenProgram),
        (vault_k, stray, UnknotError::BadVault),
        (vault_k, f.vault(1), UnknotError::BadVault),
        (cluster_k, other_cluster, UnknotError::WrongCluster),
    ];
    for (k, key, e) in cases {
        let mut ix = honest.clone();
        ix.accounts[k].pubkey = key;
        f.assert_rejected_unchanged(ix, &[], e, &[other_cluster, stray]);
    }

    // Round 1's MemberRound in a Round 2 claim, and the Round 1 account with
    // Round 2's MemberRound: the seeds tie the MemberRound to round and member.
    for (k, key) in [
        (5, member_round_pda(&f.round(1), &f.members[L].address)),
        (round_k, f.round(1)),
    ] {
        let mut ix = honest.clone();
        ix.accounts[k].pubkey = key;
        f.assert_rejected_unchanged_by(ix, &[], &[], |r| {
            assert_anchor_error(r, anchor_lang::error::ErrorCode::ConstraintSeeds)
        });
    }

    f.send(&[honest], &[]).assert_success();
    assert_eq!(f.token_balance(&f.payout_ata(L)), 13_500 * EUR);
}

// ---- abort_round -------------------------------------------------------------

/// Nobody settles Round 2. Once the settle deadline has passed, a stranger
/// aborts it; every member gets its budget back through claim, the vault ends
/// at 0 and the cluster can open the next round.
#[test]
fn test_abort_after_deadline_by_anyone() {
    let mut f = Fixture::demo_round2_ready();
    let budgets = demo_budgets("round2");
    let r = f.round_account(2);
    set_clock(&mut f.svm, r.settle_deadline);

    let stranger = Keypair::new();
    let result = f.abort(2, &stranger);
    result.assert_success();
    let event: RoundAborted = result.event().expect("RoundAborted event");
    assert_eq!(event.round, f.round(2));
    assert_eq!(f.round_account(2).state, RoundState::Aborted);
    assert_eq!(f.cluster_account().active_round, 0);

    // A late settlement cannot follow.
    let args = f.settle_args(2, &f.demo_fills("round2"));
    f.assert_settle_rejected(2, &args, UnknotError::WrongPhase);

    let total: u64 = budgets.iter().sum();
    assert_eq!(f.token_balance(&f.vault(2)), total);
    for (m, &budget) in budgets.iter().enumerate() {
        let result = f.claim(2, m);
        result.assert_success();
        assert_eq!(result.claimed().unwrap().amount, budget);
        if budget > 0 {
            assert_eq!(f.token_balance(&f.payout_ata(m)), budget);
        } else {
            assert!(f.svm.get_account(&f.payout_ata(m)).is_none());
        }
    }
    assert_eq!(f.token_balance(&f.vault(2)), 0, "every budget refunded");
    let ix = f.claim_ix(2, M, f.payout_ata(M));
    f.assert_rejected_unchanged(ix, &[], UnknotError::AlreadyClaimed, &[]);

    f.open_round(3).assert_success();
}

/// Before the settle deadline only the operator may abort; a member's admin
/// and a stranger get DeadlineNotReached, even in the last second. An aborted
/// round cannot be aborted again.
#[test]
fn test_abort_early_by_non_operator_rejected() {
    let mut f = Fixture::demo_round2_ready();
    let r = f.round_account(2);
    let stranger = Keypair::new();
    let admin = f.members[D].admin.insecure_clone();
    for t in [f.now(), r.settle_deadline - 1] {
        set_clock(&mut f.svm, t);
        for caller in [&stranger, &admin] {
            let ix = f.abort_ix(2, caller.pubkey());
            f.assert_rejected_unchanged(ix, &[caller], UnknotError::DeadlineNotReached, &[]);
        }
    }

    // The operator may abort at any time while the round is in Funding.
    set_clock(&mut f.svm, r.funding_deadline - 1);
    let operator = f.operator.insecure_clone();
    f.abort(2, &operator).assert_success();
    assert_eq!(f.round_account(2).state, RoundState::Aborted);
    assert_eq!(f.cluster_account().active_round, 0);

    let ix = f.abort_ix(2, operator.pubkey());
    f.assert_rejected_unchanged(ix, &[&operator], UnknotError::WrongPhase, &[]);

    f.claim(2, M).assert_success();
    assert_eq!(f.token_balance(&f.payout_ata(M)), 8_500 * EUR);
}

// ---- veto_invoice ------------------------------------------------------------

/// The veto window is [accepted_at, accepted_at + delay): the last second
/// works, the first second after it is DeadlinePassed.
#[test]
fn test_veto_after_delay_rejected() {
    let mut f = Fixture::with_members();
    let last = f.add_invoice(L, D, "VETO-LAST-1", 3_000 * EUR, T0 - DAY);
    let late = f.add_invoice(L, D, "VETO-LATE-1", 3_000 * EUR, T0 - DAY);
    f.accept_invoice(last).assert_success();
    f.accept_invoice(late).assert_success();
    let accepted_at = f.invoice_account(late).accepted_at;

    set_clock(&mut f.svm, accepted_at + ELIGIBILITY_DELAY - 1);
    let result = f.veto(last);
    result.assert_success();
    let event: unknot::events::InvoiceVetoed = result.event().expect("InvoiceVetoed event");
    assert_eq!(
        (event.invoice, event.debtor),
        (f.invoices[last].address, f.members[D].address)
    );
    assert_eq!(f.invoice_account(last).status, InvoiceStatus::Vetoed);

    set_clock(&mut f.svm, accepted_at + ELIGIBILITY_DELAY);
    let d = &f.members[D];
    let ix = f.veto_ix(late, d.address, d.admin.pubkey());
    let admin = d.admin.insecure_clone();
    f.assert_rejected_unchanged(ix, &[&admin], UnknotError::DeadlinePassed, &[]);
    assert_eq!(f.invoice_account(late).status, InvoiceStatus::Accepted);
}

/// Only the debtor's admin key vetoes, and only an accepted invoice: D's ops
/// key, the seller's admin, the operator and a stranger get Unauthorized; the
/// seller's admin with its own Member gets NotDebtor.
#[test]
fn test_veto_by_non_admin_rejected() {
    let mut f = Fixture::with_members();
    let i = f.add_invoice(L, D, "VETO-1", 3_000 * EUR, T0 - DAY);
    let created = f.add_invoice(L, D, "VETO-CREATED-1", 1_000 * EUR, T0 - DAY);
    f.accept_invoice(i).assert_success();

    let (d_member, l_member) = (f.members[D].address, f.members[L].address);
    let attempts = [
        (f.members[D].ops.insecure_clone(), d_member, UnknotError::Unauthorized),
        (f.members[L].admin.insecure_clone(), d_member, UnknotError::Unauthorized),
        (f.operator.insecure_clone(), d_member, UnknotError::Unauthorized),
        (Keypair::new(), d_member, UnknotError::Unauthorized),
        (f.members[L].admin.insecure_clone(), l_member, UnknotError::NotDebtor),
    ];
    for (signer, member, e) in attempts {
        let ix = f.veto_ix(i, member, signer.pubkey());
        f.assert_rejected_unchanged(ix, &[&signer], e, &[]);
    }
    assert_eq!(f.invoice_account(i).status, InvoiceStatus::Accepted);

    // Not accepted yet, then already vetoed.
    let admin = f.members[D].admin.insecure_clone();
    let ix = f.veto_ix(created, d_member, admin.pubkey());
    f.assert_rejected_unchanged(ix, &[&admin], UnknotError::InvalidInvoiceStatus, &[]);
    f.veto(i).assert_success();
    let ix = f.veto_ix(i, d_member, admin.pubkey());
    f.assert_rejected_unchanged(ix, &[&admin], UnknotError::InvalidInvoiceStatus, &[]);
}
// ---- reduce_invoice ------------------------------------------------------------

/// Only the seller's ops key reduces, by a positive cent multiple up to the
/// outstanding amount, on an invoice of the given cluster. Every bad variant
/// fails with its SPEC name and changes nothing; reducing to exactly zero works
/// and emits InvoiceReduced.
#[test]
fn test_reduce_invoice_checks() {
    let mut f = Fixture::with_accepted_invoices();
    let (other_cluster, _) = f.other_cluster();
    let i = f.inv(L, D); // seller D, EUR 3,000
    let (d, l) = (f.members[D].address, f.members[L].address);
    let attempts = [
        // The debtor's ops key with the seller's Member, and with its own Member.
        (f.members[L].ops.insecure_clone(), d, UnknotError::Unauthorized),
        (f.members[L].ops.insecure_clone(), l, UnknotError::Unauthorized),
        // The seller's admin key is not its ops key; nor is the operator's.
        (f.members[D].admin.insecure_clone(), d, UnknotError::Unauthorized),
        (f.operator.insecure_clone(), d, UnknotError::Unauthorized),
    ];
    for (signer, member, e) in attempts {
        let ix = f.reduce_ix(i, member, signer.pubkey(), 1_000 * EUR);
        f.assert_rejected_unchanged(ix, &[&signer], e, &[]);
    }

    let ops = f.members[D].ops.insecure_clone();
    for (amount, e) in [
        (0, UnknotError::NotCentMultiple),
        (CENT - 1, UnknotError::NotCentMultiple),
        (1_000 * EUR + CENT / 2, UnknotError::NotCentMultiple),
        (3_000 * EUR + CENT, UnknotError::ExceedsOutstanding),
    ] {
        let ix = f.reduce_ix(i, d, ops.pubkey(), amount);
        f.assert_rejected_unchanged(ix, &[&ops], e, &[]);
    }
    let mut ix = f.reduce_ix(i, d, ops.pubkey(), CENT);
    ix.accounts[3].pubkey = other_cluster;
    f.assert_rejected_unchanged(ix, &[&ops], UnknotError::WrongCluster, &[other_cluster]);

    let result = f.reduce(i, 3_000 * EUR);
    result.assert_success();
    let event: InvoiceReduced = result.event().expect("InvoiceReduced event");
    assert_eq!(
        (event.invoice, event.amount, event.new_outstanding),
        (f.invoices[i].address, 3_000 * EUR, 0)
    );
    let inv = f.invoice_account(i);
    assert_eq!((inv.amount, inv.outstanding, inv.status), (3_000 * EUR, 0, InvoiceStatus::Accepted));
    let ix = f.reduce_ix(i, d, ops.pubkey(), CENT);
    f.assert_rejected_unchanged(ix, &[&ops], UnknotError::ExceedsOutstanding, &[]);
}

// ---- set_ops_key ---------------------------------------------------------------

/// Only the member's own admin key replaces its ops key, and only while the
/// member is Active. The old key stops working at once.
#[test]
fn test_set_ops_key_checks() {
    let mut f = Fixture::with_members();
    // Another member's admin.
    let other_admin = f.members[S1].admin.insecure_clone();
    let ix = f.set_ops_key_ix(M, other_admin.pubkey(), other_admin.pubkey());
    f.assert_rejected_unchanged(ix, &[&other_admin], UnknotError::Unauthorized, &[]);

    // A suspended member (status written directly; set_member_status is Could).
    f.force_member_status(M, MemberStatus::Suspended);
    let admin = f.members[M].admin.insecure_clone();
    let ix = f.set_ops_key_ix(M, admin.pubkey(), Keypair::new().pubkey());
    f.assert_rejected_unchanged(ix, &[&admin], UnknotError::MemberNotActive, &[]);
    f.force_member_status(M, MemberStatus::Active);

    let old = f.members[M].ops.insecure_clone();
    let fresh = Keypair::new();
    let fresh_key = fresh.pubkey();
    f.set_ops_key(M, fresh).assert_success();
    let member = f.member_account(M);
    assert_eq!((member.ops_key, member.admin), (fresh_key, admin.pubkey()));

    let mut ix = f.create_invoice_ix(M, S1, "OLD-KEY-1", 1_000 * EUR, T0);
    ix.accounts[0].pubkey = old.pubkey();
    let address = ix.accounts[5].pubkey;
    f.assert_rejected_unchanged(ix, &[&old], UnknotError::Unauthorized, &[address]);
    f.add_invoice(M, S1, "NEW-KEY-1", 1_000 * EUR, T0);
}

// ---- client PDA vectors --------------------------------------------------------

/// Fixed PDA and ATA vectors shared with packages/client/test/pdas.test.ts: the
/// TypeScript helpers and this program must derive the same addresses. Run with
/// UPDATE_PDA_VECTORS=1 to rewrite the file after a seed change.
#[test]
fn test_pda_vectors_match_client() {
    use anchor_lang::prelude::Pubkey;
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/client/test/pda-vectors.json"
    );
    let operator = Pubkey::new_from_array([1; 32]);
    let cluster_id = 7u64;
    let vat_hash = [2u8; 32];
    let inv_key = [3u8; 32];
    let mint = Pubkey::new_from_array([4; 32]);
    let payout_owner = Pubkey::new_from_array([5; 32]);

    let cluster = cluster_pda(&operator, cluster_id);
    let member = member_pda(&cluster, &vat_hash);
    let invoice = invoice_pda(&cluster, &member, &inv_key);
    let round1 = round_pda(&cluster, 1);
    let round2 = round_pda(&cluster, 2);
    let member_round = member_round_pda(&round1, &member);
    let ata_with = |owner: &Pubkey, program: &Pubkey| {
        anchor_spl::associated_token::get_associated_token_address_with_program_id(owner, &mint, program)
    };
    let hex = |b: &[u8]| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
    let expected = serde_json::json!({
        "programId": unknot::ID.to_string(),
        "inputs": {
            "operator": operator.to_string(),
            "clusterId": cluster_id.to_string(),
            "vatHash": hex(&vat_hash),
            "invKey": hex(&inv_key),
            "mint": mint.to_string(),
            "payoutOwner": payout_owner.to_string(),
        },
        "cluster": cluster.to_string(),
        "member": member.to_string(),
        "invoice": invoice.to_string(),
        "round1": round1.to_string(),
        "round2": round2.to_string(),
        "memberRound": member_round.to_string(),
        "vaultToken": ata_with(&round1, &anchor_spl::token::ID).to_string(),
        "vaultToken2022": ata_with(&round1, &anchor_spl::token_2022::ID).to_string(),
        "payoutAta": ata_with(&payout_owner, &anchor_spl::token::ID).to_string(),
    });
    if std::env::var("UPDATE_PDA_VECTORS").is_ok() {
        std::fs::write(path, serde_json::to_string_pretty(&expected).unwrap() + "\n").unwrap();
    }
    let file: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).expect("pda-vectors.json")).unwrap();
    assert_eq!(file, expected, "packages/client/test/pda-vectors.json is stale");
}
