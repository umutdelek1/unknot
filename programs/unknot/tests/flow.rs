//! Happy path for instructions 1-6: cluster, five members, the ten demo
//! invoices created and accepted, a round opened, budgets deposited (0 and > 0).

mod common;

use common::*;
use unknot::state::{InvoiceStatus, MemberStatus, RoundState};

#[test]
fn test_cluster_and_members() {
    let f = Fixture::with_members();

    let c = f.cluster_account();
    assert_eq!(c.operator, solana_signer::Signer::pubkey(&f.operator));
    assert_eq!(c.mint, f.mint);
    assert_eq!(c.token_program, anchor_spl::token::ID);
    assert_eq!(c.eligibility_delay_s, ELIGIBILITY_DELAY);
    assert_eq!(c.min_window_s, MIN_WINDOW);
    assert_eq!((c.round_counter, c.active_round), (0, 0));

    for (i, m) in f.members.iter().enumerate() {
        let a = f.member_account(i);
        assert_eq!(a.cluster, f.cluster);
        assert_eq!(a.vat_hash, m.vat_hash);
        assert_eq!(a.vat, padded::<16>(&m.vat));
        assert_eq!(a.name, padded::<32>(&m.name));
        assert_eq!(a.admin, solana_signer::Signer::pubkey(&m.admin));
        assert_eq!(a.ops_key, solana_signer::Signer::pubkey(&m.ops));
        assert_eq!(a.payout_owner, solana_signer::Signer::pubkey(&m.admin));
        assert_eq!(a.status, MemberStatus::Active);
    }
}

#[test]
fn test_demo_invoices_created_and_accepted() {
    let mut f = Fixture::with_members();
    f.load_demo_invoices();
    assert_eq!(f.invoices.len(), 10);

    for i in 0..f.invoices.len() {
        f.create_invoice(i).assert_success();
        let inv = f.invoice_account(i);
        let d = &f.invoices[i];
        assert_eq!(inv.cluster, f.cluster);
        assert_eq!(inv.seller, f.members[d.seller].address);
        assert_eq!(inv.debtor, f.members[d.debtor].address);
        assert_eq!(inv.amount, d.amount);
        assert_eq!(inv.outstanding, d.amount);
        assert_eq!(inv.due_ts, f.due_ts(i));
        assert_eq!(inv.inv_key, inv_key(&d.number, 2026));
        assert_eq!(inv.status, InvoiceStatus::Created);
        assert_eq!(inv.accepted_at, 0);
    }

    f.warp(7);
    let accepted_at = f.now();
    for i in 0..f.invoices.len() {
        f.accept_invoice(i).assert_success();
        let inv = f.invoice_account(i);
        assert_eq!(inv.status, InvoiceStatus::Accepted);
        assert_eq!(inv.accepted_at, accepted_at);
    }

    let total: u64 = (0..10).map(|i| f.invoice_account(i).outstanding).sum();
    assert_eq!(total, 199_000 * EUR, "demo debt is EUR 199,000");
}

#[test]
fn test_open_round_and_deposits() {
    let mut f = Fixture::with_accepted_invoices();
    f.warp(ELIGIBILITY_DELAY + 1);

    let opened_at = f.now();
    f.open_round(1).assert_success();
    let c = f.cluster_account();
    assert_eq!((c.round_counter, c.active_round), (1, 1));
    let r = f.round_account(1);
    assert_eq!(r.cluster, f.cluster);
    assert_eq!(r.id, 1);
    assert_eq!(r.state, RoundState::Funding);
    assert_eq!(r.solver, solana_signer::Signer::pubkey(&f.solver));
    assert_eq!(r.cutoff_ts, opened_at);
    assert_eq!(r.funding_deadline, opened_at + FUNDING_WINDOW);
    assert_eq!(
        r.settle_deadline,
        opened_at + FUNDING_WINDOW + SETTLE_WINDOW
    );
    assert_eq!((r.total_budget, r.total_x), (0, 0));

    // Vault: ATA(round, mint, token program), owned by the round PDA, empty.
    let vault = f.vault(1);
    let data = f.svm.get_account(&vault).unwrap().data;
    assert_eq!(&data[0..32], f.mint.as_ref());
    assert_eq!(&data[32..64], f.round(1).as_ref());
    assert_eq!(f.token_balance(&vault), 0);

    // Cashless participation: amount 0, no token account at all.
    for m in 0..5 {
        f.deposit(1, m, 0).assert_success();
        let mr = f.member_round_account(1, m);
        assert_eq!(mr.round, f.round(1));
        assert_eq!(mr.member, f.members[m].address);
        assert_eq!((mr.budget, mr.net, mr.claimed), (0, 0, false));
    }
    assert_eq!(f.round_account(1).total_budget, 0);

    // Cash budget: M deposits EUR 8,500, then tops up EUR 0.50; D deposits EUR 6,450.
    let m_source = f.fund_ops(0, 10_000 * EUR);
    f.deposit(1, 0, 8_500 * EUR).assert_success();
    f.deposit(1, 0, 500_000).assert_success();
    let d_source = f.fund_ops(4, 6_450 * EUR);
    f.deposit(1, 4, 6_450 * EUR).assert_success();

    assert_eq!(f.member_round_account(1, 0).budget, 8_500 * EUR + 500_000);
    assert_eq!(f.member_round_account(1, 4).budget, 6_450 * EUR);
    assert_eq!(f.member_round_account(1, 1).budget, 0);
    let total = 8_500 * EUR + 500_000 + 6_450 * EUR;
    assert_eq!(f.round_account(1).total_budget, total);
    assert_eq!(f.token_balance(&vault), total);
    assert_eq!(
        f.token_balance(&m_source),
        10_000 * EUR - 8_500 * EUR - 500_000
    );
    assert_eq!(f.token_balance(&d_source), 0);
}
