//! Attack -> test matrix (docs/SPEC.md, plan section 4.3): one directed test per
//! row that instructions 1-10 cover. Every rejection also shows that the program
//! accounts did not change, byte for byte; where it makes sense, the honest
//! settlement still goes through afterwards (a rejected attack blocks nothing).

mod common;

use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;
use unknot::{
    constants::CENT,
    errors::UnknotError,
    state::{InvoiceStatus, RoundState},
};

/// Demo Round 2 settled with the reference x values; nobody has claimed yet.
/// S1 is owed EUR 3,100 and L EUR 13,500; the other three claims are 0.
fn demo_round2_settled() -> Fixture {
    let mut f = Fixture::demo_round2_ready();
    let args = f.settle_args(2, &f.demo_fills("round2"));
    f.settle(2, &args).assert_success();
    f
}

/// Row 1 (KAPI-1 test 1): moving another member's share elsewhere. After
/// Round 2, L is owed EUR 13,500. A claim needs no signature of the member, so
/// the attacker only chooses accounts: L's claim sent to the attacker's token
/// account, to S1's payout account, and to L's ops key's token account; the
/// destination check (the first constraint) rejects all three. Swapping in S1's
/// Member to match S1's payout account fails on L's MemberRound seeds. The
/// stranger can still trigger L's claim, but the money lands only in L's
/// payout account.
#[test]
fn test_claim_redirect_rejected() {
    let mut f = demo_round2_settled();
    // S1 claims first, so its payout account exists and holds EUR 3,100.
    f.claim(2, S1).assert_success();
    assert_eq!(f.token_balance(&f.payout_ata(S1)), 3_100 * EUR);

    let attacker = Keypair::new();
    let attacker_ata = f.fund_ops_raw_for(&attacker.pubkey());
    let l_ops_ata = f.fund_ops(L, 0);
    for destination in [attacker_ata, f.payout_ata(S1), l_ops_ata] {
        let ix = f.claim_ix(2, L, destination);
        f.assert_rejected_unchanged(
            ix,
            &[],
            UnknotError::WrongPayoutAccount,
            &[attacker_ata, l_ops_ata],
        );
    }

    // The attacker also names itself as payout owner: still the destination
    // check, which reads the payout owner from L's Member account.
    let mut ix = f.claim_ix(2, L, attacker_ata);
    ix.accounts[2].pubkey = attacker.pubkey();
    f.assert_rejected_unchanged(ix, &[], UnknotError::WrongPayoutAccount, &[attacker_ata]);

    // S1's Member and payout account with L's MemberRound.
    let mut ix = f.claim_ix(2, S1, f.payout_ata(S1));
    ix.accounts[5].pubkey = member_round_pda(&f.round(2), &f.members[L].address);
    f.assert_rejected_unchanged_by(ix, &[], &[attacker_ata], |r| {
        assert_anchor_error(r, anchor_lang::error::ErrorCode::ConstraintSeeds)
    });

    assert_eq!(f.token_balance(&attacker_ata), 0);
    assert_eq!(f.token_balance(&f.vault(2)), 13_500 * EUR);

    // Anyone may trigger the claim: the attacker pays the fee and the rent of
    // L's payout account, and the money still lands only there.
    f.svm.airdrop(&attacker.pubkey(), 1_000_000_000).unwrap();
    let mut ix = f.claim_ix(2, L, f.payout_ata(L));
    ix.accounts[10].pubkey = attacker.pubkey();
    f.send_paid_by(&attacker, &[ix]).assert_success();
    assert_eq!(f.token_balance(&f.payout_ata(L)), 13_500 * EUR);
    assert_eq!(f.token_balance(&f.payout_ata(S1)), 3_100 * EUR);
    assert_eq!(f.token_balance(&attacker_ata), 0);
    assert_eq!(f.token_balance(&f.vault(2)), 0);
}

/// Row 2: claiming twice. L's second claim and a second zero claim by M both
/// fail with AlreadyClaimed; the vault keeps what the others are owed.
#[test]
fn test_double_claim_rejected() {
    let mut f = demo_round2_settled();
    f.claim(2, L).assert_success();
    assert_eq!(f.token_balance(&f.payout_ata(L)), 13_500 * EUR);
    assert_eq!(f.token_balance(&f.vault(2)), 3_100 * EUR);

    let ix = f.claim_ix(2, L, f.payout_ata(L));
    f.assert_rejected_unchanged(ix, &[], UnknotError::AlreadyClaimed, &[]);

    f.claim(2, M).assert_success();
    let ix = f.claim_ix(2, M, f.payout_ata(M));
    f.assert_rejected_unchanged(ix, &[], UnknotError::AlreadyClaimed, &[]);

    // S1's EUR 3,100 is still there for S1.
    f.claim(2, S1).assert_success();
    assert_eq!(f.token_balance(&f.vault(2)), 0);
    assert_eq!(f.token_balance(&f.payout_ata(L)), 13_500 * EUR);
}

/// Row 7: aborting a settled, partly claimed round would let every member
/// claim its budget again from a vault S1 has already drawn on. Neither the
/// operator (any time) nor anyone after the settle deadline can abort it.
#[test]
fn test_abort_settled_rejected() {
    let mut f = demo_round2_settled();
    f.claim(2, S1).assert_success();

    let operator = f.operator.insecure_clone();
    let ix = f.abort_ix(2, operator.pubkey());
    f.assert_rejected_unchanged(ix, &[&operator], UnknotError::WrongPhase, &[]);

    let deadline = f.round_account(2).settle_deadline;
    set_clock(&mut f.svm, deadline + DAY);
    let stranger = Keypair::new();
    let ix = f.abort_ix(2, stranger.pubkey());
    f.assert_rejected_unchanged(ix, &[&stranger], UnknotError::WrongPhase, &[]);

    assert_eq!(f.round_account(2).state, RoundState::Settled);
    for m in [M, S2, L, D] {
        f.claim(2, m).assert_success();
    }
    assert_eq!(f.token_balance(&f.vault(2)), 0);
    assert_eq!(f.token_balance(&f.payout_ata(L)), 13_500 * EUR);
}

/// Row 3: a settlement that spends more than a member's budget. The legs still
/// sum to zero, so ΣΔ == 0 alone would not catch it; net + Δ ≥ −budget does.
#[test]
fn test_overbudget_settle_rejected() {
    let mut f = Fixture::demo_round2_ready();
    let honest = f.demo_fills("round2");

    // One cent more from D to M: D's net would end one cent below -budget.
    let d_m = f.invoices[f.inv(D, M)].address;
    let mut fills = honest.clone();
    fills.iter_mut().find(|x| x.invoice == d_m).unwrap().x += CENT;
    let args = f.settle_args(2, &fills);
    f.assert_settle_rejected(2, &args, UnknotError::BudgetDeficit);

    // Every leg at its full outstanding amount (the attack in the Python model).
    let full: Vec<Fill> = honest
        .iter()
        .map(|x| {
            let i = f.invoices.iter().position(|v| v.address == x.invoice).unwrap();
            Fill {
                invoice: x.invoice,
                x: f.invoice_account(i).outstanding,
            }
        })
        .collect();
    let args = f.settle_args(2, &full);
    f.assert_settle_rejected(2, &args, UnknotError::BudgetDeficit);

    // The honest settlement goes through; D and M end exactly at -budget.
    let args = f.settle_args(2, &honest);
    f.settle(2, &args).assert_success();
    assert_eq!(f.member_round_account(2, D).net, -i128::from(6_450 * EUR));
    assert_eq!(f.member_round_account(2, M).net, -i128::from(8_500 * EUR));
}

/// Row 4: the same invoice twice in one settlement. L→D (EUR 3,000 outstanding)
/// twice at 2,750 against D→L at 5,500: nets 0, budgets hold, and each L→D leg
/// passes x ≤ outstanding against the same loaded value. Without the order rule
/// the nets would move 5,500 while L→D drops by only 2,750 (paid ≠ closed).
#[test]
fn test_duplicate_invoice_rejected() {
    let mut f = Fixture::demo_round1_ready();
    let (l_d, d_l) = (
        f.invoices[f.inv(L, D)].address,
        f.invoices[f.inv(D, L)].address,
    );
    let fills = [
        Fill {
            invoice: l_d,
            x: 2_750 * EUR,
        },
        Fill {
            invoice: l_d,
            x: 2_750 * EUR,
        },
        Fill {
            invoice: d_l,
            x: 5_500 * EUR,
        },
    ];
    let args = f.settle_args(1, &fills);
    assert_eq!(args.invoices.iter().filter(|a| **a == l_d).count(), 2);
    f.assert_settle_rejected(1, &args, UnknotError::AccountsNotSorted);

    let honest = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &honest).assert_success();
}

/// Row 4: the same MemberRound twice. In Round 2, M pays S1 EUR 8,500 through
/// one copy of its MemberRound and receives D's 6,450 through the other: each
/// copy is within M's budget and ΣΔ = 0. Without the order rule the second
/// write would erase the first: M's net would end at +6,450 instead of −2,050
/// and the claims would exceed the vault by 8,500.
#[test]
fn test_duplicate_member_rejected() {
    let mut f = Fixture::demo_round2_ready();
    let fills = [
        Fill {
            invoice: f.invoices[f.inv(M, S1)].address,
            x: 8_500 * EUR,
        },
        Fill {
            invoice: f.invoices[f.inv(D, M)].address,
            x: 6_450 * EUR,
        },
    ];
    let mut args = f.settle_args(2, &fills);
    let m_mr = member_round_pda(&f.round(2), &f.members[M].address);
    let k = args.member_rounds.iter().position(|a| *a == m_mr).unwrap();
    // M pays through copy k and receives through copy k + 1.
    args.member_rounds.insert(k + 1, m_mr);
    let k = u8::try_from(k).unwrap();
    for leg in &mut args.legs {
        if leg.debtor_mr > k {
            leg.debtor_mr += 1;
        }
        if leg.seller_mr >= k {
            leg.seller_mr += 1;
        }
    }
    f.assert_settle_rejected(2, &args, UnknotError::AccountsNotSorted);

    let honest = f.settle_args(2, &f.demo_fills("round2"));
    f.settle(2, &honest).assert_success();
}

/// Row 5: the (unclaimed) MemberRound of an earlier round. M deposited
/// EUR 8,500 in Round 1 and never claimed it. In Round 2 the solver books M's
/// payments (net −8,500) on that Round 1 account, where the old budget covers
/// them. Without the back-reference check this passes, M could still claim its
/// full Round 2 budget, and the Round 2 vault would come up 8,500 short.
#[test]
fn test_old_member_round_rejected() {
    let mut f = Fixture::with_accepted_invoices();
    f.warp(ELIGIBILITY_DELAY);
    let mut budgets1 = demo_budgets("round1");
    budgets1[M] = 8_500 * EUR;
    f.ready_round(1, &budgets1);
    let args = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &args).assert_success();
    f.ready_round(2, &demo_budgets("round2"));

    let fills = f.demo_fills("round2");
    let (r1, r2) = (f.round(1), f.round(2));
    let m = f.members[M].address;
    let args = to_settle_args(&fills, &f.settle_invoices(), |member| {
        member_round_pda(if *member == m { &r1 } else { &r2 }, member)
    });
    let old = f.member_round_account(1, M);
    assert!(args.member_rounds.contains(&member_round_pda(&r1, &m)));
    assert_eq!((old.budget, old.net, old.claimed), (8_500 * EUR, 0, false));
    f.assert_settle_rejected(2, &args, UnknotError::WrongRound);

    let honest = f.settle_args(2, &fills);
    f.settle(2, &honest).assert_success();
}

/// Row 6: an invoice of another cluster (same operator, same demo data,
/// accepted at the same time), with legs pointing at this round's
/// MemberRounds as if it were this cluster's L→D invoice.
#[test]
fn test_cross_cluster_invoice_rejected() {
    let mut f = Fixture::with_accepted_invoices();
    let (other, foreign) = f.other_cluster();
    f.warp(ELIGIBILITY_DELAY);
    f.ready_round(1, &demo_budgets("round1"));

    let i = f.inv(L, D);
    let (ours, theirs) = (f.invoices[i].address, foreign[i]);
    let mut invoices = f.settle_invoices();
    invoices.push(SettleInvoice {
        address: theirs,
        ..invoices[i]
    });
    let fills: Vec<Fill> = f
        .demo_fills("round1")
        .into_iter()
        .map(|x| if x.invoice == ours { Fill { invoice: theirs, ..x } } else { x })
        .collect();
    let round = f.round(1);
    let args = to_settle_args(&fills, &invoices, |m| member_round_pda(&round, m));
    assert!(args.invoices.contains(&theirs));

    let ix = f.settle_ix(1, &args);
    let solver = f.solver.insecure_clone();
    let mut extra = foreign.clone();
    extra.push(other);
    f.assert_rejected_unchanged(ix, &[&solver], UnknotError::WrongCluster, &extra);

    let honest = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &honest).assert_success();
}

/// Row 8: x above the outstanding amount. EUR 1,000 more pushed around the cycle
/// M→S1→S2→L→D→M keeps every net at 0 and within budget, but L→D has only
/// EUR 3,000 outstanding; without the cap it would go negative.
#[test]
fn test_exceeds_outstanding_rejected() {
    let mut f = Fixture::demo_round1_ready();
    let mut fills = f.demo_fills("round1");
    for (d, s) in [(M, S1), (S1, S2), (S2, L), (L, D), (D, M)] {
        let a = f.invoices[f.inv(d, s)].address;
        fills.iter_mut().find(|x| x.invoice == a).unwrap().x += 1_000 * EUR;
    }
    let args = f.settle_args(1, &fills);
    f.assert_settle_rejected(1, &args, UnknotError::ExceedsOutstanding);

    // One cent over is already too much.
    let l_d = f.invoices[f.inv(L, D)].address;
    let mut fills = f.demo_fills("round1");
    fills.iter_mut().find(|x| x.invoice == l_d).unwrap().x += CENT;
    let args = f.settle_args(1, &fills);
    f.assert_settle_rejected(1, &args, UnknotError::ExceedsOutstanding);

    // Exactly the outstanding amount closes the invoice.
    let honest = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &honest).assert_success();
    assert_eq!(f.invoice_account(f.inv(L, D)).outstanding, 0);
}

/// Row 10: fake debt booked with a compromised ops key. L (the attacker) sets
/// its real debt to D (L→D, EUR 3,000) off against an invoice "D owes L
/// EUR 3,000" that D's stolen ops key accepted. Nets are 0 and budgets hold;
/// only accepted_at + delay ≤ cutoff stops it.
#[test]
fn test_not_yet_eligible() {
    let mut f = Fixture::with_accepted_invoices(); // demo invoices accepted at T0
    // LATE-1 is accepted one second after the demo invoices.
    f.warp(1);
    let late = f.add_invoice(L, D, "LATE-1", 3_000 * EUR, T0 - DAY);
    f.accept_invoice(late).assert_success();
    // The round opens one delay after T0: the demo invoices are eligible with
    // no second to spare, LATE-1 misses by one second.
    f.warp(ELIGIBILITY_DELAY - 1);
    f.open_round(1).assert_success();
    let r = f.round_account(1);
    assert_eq!(r.cutoff_ts, T0 + ELIGIBILITY_DELAY);
    for m in 0..5 {
        f.deposit(1, m, 0).assert_success();
    }
    // FAKE-1 is booked and accepted while the round is open, late enough that
    // its veto window is still open when the funding window closes.
    let fake_accepted_at = r.funding_deadline - ELIGIBILITY_DELAY + 1;
    set_clock(&mut f.svm, fake_accepted_at);
    let fake = f.add_invoice(L, D, "FAKE-1", 3_000 * EUR, T0 - DAY);
    f.accept_invoice(fake).assert_success();
    assert_eq!(f.invoice_account(fake).status, InvoiceStatus::Accepted);
    set_clock(&mut f.svm, r.funding_deadline);

    let real = f.invoices[f.inv(L, D)].address;
    for i in [late, fake] {
        let fills = [
            Fill {
                invoice: real,
                x: 3_000 * EUR,
            },
            Fill {
                invoice: f.invoices[i].address,
                x: 3_000 * EUR,
            },
        ];
        let args = f.settle_args(1, &fills);
        f.assert_settle_rejected(1, &args, UnknotError::NotYetEligible);
    }
    // D's admin vetoes FAKE-1 in the last second of its delay; from now on no
    // round can use it.
    assert_eq!(f.now(), fake_accepted_at + ELIGIBILITY_DELAY - 1);
    f.veto(fake).assert_success();
    assert_eq!(f.invoice_account(fake).status, InvoiceStatus::Vetoed);
    let fills = [
        Fill {
            invoice: real,
            x: 3_000 * EUR,
        },
        Fill {
            invoice: f.invoices[fake].address,
            x: 3_000 * EUR,
        },
    ];
    let args = f.settle_args(1, &fills);
    f.assert_settle_rejected(1, &args, UnknotError::InvalidInvoiceStatus);

    // LATE-1's delay is over: too late to veto it.
    let d = &f.members[D];
    let ix = f.veto_ix(late, d.address, d.admin.pubkey());
    let admin = d.admin.insecure_clone();
    f.assert_rejected_unchanged(ix, &[&admin], UnknotError::DeadlinePassed, &[]);
    assert_eq!(f.invoice_account(late).status, InvoiceStatus::Accepted);

    // The demo invoices, accepted exactly one delay before the cutoff, settle.
    let honest = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &honest).assert_success();
}

/// Row 11: an invoice due one second after the cutoff, in the same 2-cycle shape
/// as row 10. An invoice due exactly at the cutoff settles.
#[test]
fn test_not_due() {
    let mut f = Fixture::with_accepted_invoices();
    let cutoff = T0 + ELIGIBILITY_DELAY;
    let later = f.add_invoice(L, D, "DUE-LATER-1", 3_000 * EUR, cutoff + 1);
    let at_cutoff = f.add_invoice(L, D, "DUE-AT-CUTOFF-1", 3_000 * EUR, cutoff);
    f.accept_invoice(later).assert_success();
    f.accept_invoice(at_cutoff).assert_success();
    f.warp(ELIGIBILITY_DELAY);
    f.ready_round(1, &demo_budgets("round1"));
    assert_eq!(f.round_account(1).cutoff_ts, cutoff);

    let real = f.invoices[f.inv(L, D)].address;
    let (later_addr, at_cutoff_addr) = (f.invoices[later].address, f.invoices[at_cutoff].address);
    let two_cycle = |other| {
        [
            Fill {
                invoice: real,
                x: 3_000 * EUR,
            },
            Fill {
                invoice: other,
                x: 3_000 * EUR,
            },
        ]
    };
    let args = f.settle_args(1, &two_cycle(later_addr));
    f.assert_settle_rejected(1, &args, UnknotError::NotDue);

    let args = f.settle_args(1, &two_cycle(at_cutoff_addr));
    f.settle(1, &args).assert_success();
    assert_eq!(f.invoice_account(at_cutoff).outstanding, 0);
}

/// Row 15: a settlement signed by someone other than the round's solver: the
/// operator, a member's ops key, a stranger.
#[test]
fn test_nonsolver_settle_rejected() {
    let mut f = Fixture::demo_round1_ready();
    let args = f.settle_args(1, &f.demo_fills("round1"));
    let intruders = [
        f.operator.insecure_clone(),
        f.members[L].ops.insecure_clone(),
        Keypair::new(),
    ];
    for intruder in &intruders {
        let ix = f.settle_ix_as(1, &args, intruder.pubkey());
        f.assert_rejected_unchanged(ix, &[intruder], UnknotError::NotSolver, &[]);
    }
    f.settle(1, &args).assert_success();
}

/// Row 9: a vault ATA created in advance by anyone cannot block the round.
#[test]
fn test_precreated_vault_ok() {
    let mut f = Fixture::with_accepted_invoices();
    f.warp(ELIGIBILITY_DELAY + 1);

    let round = f.round(1);
    let create = anchor_spl::associated_token::spl_associated_token_account::instruction::create_associated_token_account_idempotent(
        &f.payer.pubkey(),
        &round,
        &f.mint,
        &anchor_spl::token::ID,
    );
    f.send(&[create], &[]).assert_success();
    assert!(
        f.svm.get_account(&f.vault(1)).is_some(),
        "vault exists before the round"
    );

    f.open_round(1).assert_success();
    let data = f.svm.get_account(&f.vault(1)).unwrap().data;
    assert_eq!(&data[0..32], f.mint.as_ref());
    assert_eq!(&data[32..64], round.as_ref());
    assert_eq!(f.cluster_account().active_round, 1);
}

/// Row 12: a second invoice with the same number fails with the System
/// Program's "already in use" error (shown as DuplicateInvoice).
#[test]
fn test_duplicate_invoice_number() {
    let mut f = Fixture::with_accepted_invoices();
    let watch = [f.invoices[0].address, f.cluster];
    let before = f.snapshot(&watch);

    let (seller, debtor, number) = (
        f.invoices[0].seller,
        f.invoices[0].debtor,
        f.invoices[0].number.clone(),
    );
    let ix = f.create_invoice_ix(seller, debtor, &number, 1_000 * EUR, T0);
    let ops = f.members[seller].ops.insecure_clone();
    assert_already_in_use(&f.send(&[ix], &[&ops]));

    assert_eq!(f.snapshot(&watch), before);
    assert_eq!(f.invoice_account(0).status, InvoiceStatus::Accepted);
}

/// Row 14: an invoice to oneself.
#[test]
fn test_self_invoice_rejected() {
    let mut f = Fixture::with_members();
    let ix = f.create_invoice_ix(0, 0, "SELF-1", 1_000 * EUR, T0);
    let ops = f.members[0].ops.insecure_clone();
    assert_unknot_error(&f.send(&[ix], &[&ops]), UnknotError::SelfInvoice);
}

/// Row 17: amounts that are not a positive multiple of one cent, in
/// create_invoice and in settle_round's x.
#[test]
fn test_sub_cent_rejected() {
    let mut f = Fixture::with_accepted_invoices();
    let ops = f.members[M].ops.insecure_clone();
    for (n, amount) in [("SUB-1", 1_234_567u64), ("SUB-2", 5_000), ("ZERO-1", 0)] {
        let ix = f.create_invoice_ix(M, S1, n, amount, T0);
        assert_unknot_error(&f.send(&[ix], &[&ops]), UnknotError::NotCentMultiple);
    }
    // One cent is fine.
    let ix = f.create_invoice_ix(M, S1, "CENT-1", CENT, T0);
    f.send(&[ix], &[&ops]).assert_success();

    // settle_round: the 2-cycle L→D / D→L with x below a cent, between two
    // cents, or zero.
    f.warp(ELIGIBILITY_DELAY);
    f.ready_round(1, &demo_budgets("round1"));
    let (l_d, d_l) = (
        f.invoices[f.inv(L, D)].address,
        f.invoices[f.inv(D, L)].address,
    );
    let two_cycle = |x| [Fill { invoice: l_d, x }, Fill { invoice: d_l, x }];
    for x in [CENT - 1, 3_000 * EUR - CENT / 2, 0] {
        let args = f.settle_args(1, &two_cycle(x));
        f.assert_settle_rejected(1, &args, UnknotError::NotCentMultiple);
    }
    let args = f.settle_args(1, &two_cycle(CENT));
    f.settle(1, &args).assert_success();
}
