//! Attack -> test matrix (docs/SPEC.md, plan section 4.3): a directed test for
//! every one of the 18 rows. Each test sends the attack, expects the SPEC's
//! error name (plan section 1.5 where the SPEC has none) and shows that the
//! accounts did not change, byte for byte; where it makes sense, the honest
//! operation still goes through afterwards (a rejected attack blocks nothing).
//!
//! `attack_row(n)` and the rejection helpers print `[attack-matrix]` lines;
//! `node scripts/attack-matrix.ts` turns them into docs/attack-matrix.md.

mod common;

use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;
use anchor_lang::{
    prelude::Pubkey,
    solana_program::{instruction::Instruction, system_instruction, system_program},
};
use anchor_spl::{
    associated_token,
    token_2022::{
        self,
        spl_token_2022::{extension::ExtensionType, instruction as token_2022_ix, state::Mint},
    },
};
use unknot::{
    constants::CENT,
    errors::UnknotError,
    events::InvoiceReduced,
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
    attack_row(1);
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
    attack_row(2);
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
    attack_row(7);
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
    attack_row(3);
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
    attack_row(4);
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
    attack_row(4);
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
    attack_row(5);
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
    attack_row(6);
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
    attack_row(8);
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
    attack_row(10);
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
    attack_row(11);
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
    attack_row(15);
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

/// Row 9: locking the round by creating its vault first. Before the round
/// exists, an outsider pays for ATA(round, mint) and for ATA(round, other
/// mint), and donates tokens to the first. Naming the other-mint account as
/// vault fails with BadVault; the honest open_round adopts the existing vault
/// (idempotent creation, owner and mint checked), and the round deposits,
/// settles and pays out as usual. The donation is not counted as anyone's
/// budget and stays in the vault.
#[test]
fn test_precreated_vault_ok() {
    attack_row(9);
    let mut f = Fixture::with_accepted_invoices();
    f.warp(ELIGIBILITY_DELAY);
    let other_mint = f.other_mint();
    let (round, vault) = (f.round(1), f.vault(1));
    let other_vault = ata(&round, &other_mint);

    let outsider = Keypair::new();
    f.svm.airdrop(&outsider.pubkey(), 1_000_000_000).unwrap();
    for mint in [f.mint, other_mint] {
        let create = associated_token::spl_associated_token_account::instruction::create_associated_token_account_idempotent(
            &outsider.pubkey(),
            &round,
            &mint,
            &anchor_spl::token::ID,
        );
        f.send_paid_by(&outsider, &[create]).assert_success();
    }
    let donation = 5 * EUR;
    litesvm_token::MintTo::new(&mut f.svm, &f.mint_authority, &f.mint, &vault, donation)
        .send()
        .unwrap();
    assert_eq!(f.token_balance(&vault), donation);

    let operator = f.operator.insecure_clone();
    let mut ix = f.open_round_ix(1);
    ix.accounts[6].pubkey = other_vault;
    f.assert_rejected_unchanged(
        ix,
        &[&operator],
        UnknotError::BadVault,
        &[round, vault, other_vault],
    );

    f.open_round(1).assert_success();
    matrix_liveness("open_round adopts a vault created and funded in advance");
    let data = f.svm.get_account(&vault).unwrap().data;
    assert_eq!(&data[0..32], f.mint.as_ref());
    assert_eq!(&data[32..64], round.as_ref());
    assert_eq!(f.cluster_account().active_round, 1);

    // The round runs as usual: M deposits EUR 100, the rest 0.
    f.fund_ops(M, 100 * EUR);
    for m in 0..5 {
        let amount = if m == M { 100 * EUR } else { 0 };
        f.deposit(1, m, amount).assert_success();
    }
    assert_eq!(f.round_account(1).total_budget, 100 * EUR);
    f.warp(FUNDING_WINDOW);
    let args = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &args).assert_success();
    for m in 0..5 {
        f.claim(1, m).assert_success();
    }
    matrix_liveness("deposit_budget, settle_round and claim in that round");
    assert_eq!(f.token_balance(&f.payout_ata(M)), 100 * EUR);
    assert_eq!(f.token_balance(&vault), donation);
    assert_eq!(f.token_balance(&other_vault), 0);
}

/// Row 12: a second invoice with the same number fails with the System
/// Program's "already in use" error (shown as DuplicateInvoice).
/// The seller tries to register invoice 0's number again with a smaller amount
/// and a later due date, which would reset its status to Created.
#[test]
fn test_duplicate_invoice_number() {
    attack_row(12);
    let mut f = Fixture::with_accepted_invoices();
    let (seller, debtor, number) = (
        f.invoices[0].seller,
        f.invoices[0].debtor,
        f.invoices[0].number.clone(),
    );
    let ix = f.create_invoice_ix(seller, debtor, &number, 1_000 * EUR, T0);
    let ops = f.members[seller].ops.insecure_clone();
    f.assert_rejected_unchanged_by(ix, &[&ops], &[], assert_already_in_use);

    let inv = f.invoice_account(0);
    assert_eq!(inv.status, InvoiceStatus::Accepted);
    assert_eq!((inv.amount, inv.outstanding), (f.invoices[0].amount, f.invoices[0].amount));
}

/// Row 14: an invoice to oneself. A member that is both seller and debtor
/// could accept its own claim and pull other members' cash through a round.
#[test]
fn test_self_invoice_rejected() {
    attack_row(14);
    let mut f = Fixture::with_members();
    let ix = f.create_invoice_ix(L, L, "SELF-1", 1_000 * EUR, T0);
    let address = ix.accounts[5].pubkey;
    let ops = f.members[L].ops.insecure_clone();
    f.assert_rejected_unchanged(ix, &[&ops], UnknotError::SelfInvoice, &[address]);
    assert!(f.svm.get_account(&address).is_none());
}

/// Row 17: amounts that are not a positive multiple of one cent, in
/// create_invoice and in settle_round's x.
#[test]
fn test_sub_cent_rejected() {
    attack_row(17);
    let mut f = Fixture::with_accepted_invoices();
    let ops = f.members[M].ops.insecure_clone();
    for (n, amount) in [("SUB-1", 1_234_567u64), ("SUB-2", 5_000), ("ZERO-1", 0)] {
        let ix = f.create_invoice_ix(M, S1, n, amount, T0);
        let address = ix.accounts[5].pubkey;
        f.assert_rejected_unchanged(ix, &[&ops], UnknotError::NotCentMultiple, &[address]);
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

/// Row 10, the stolen key itself: D's admin replaces D's ops key with
/// set_ops_key (SPEC #12). Neither the thief nor the operator nor another
/// member can do that. Afterwards the thief can no longer accept fake debt for
/// D, issue invoices as D, deposit as D or take the key back; D's new key works.
#[test]
fn test_stolen_ops_key_rotated() {
    attack_row(10);
    let mut f = Fixture::with_members();
    let fake = f.add_invoice(L, D, "FAKE-2", 3_000 * EUR, T0 - DAY);
    let thief = f.members[D].ops.insecure_clone();
    let d_member = f.members[D].address;

    let intruders = [
        thief.insecure_clone(),
        f.operator.insecure_clone(),
        f.members[L].admin.insecure_clone(),
        Keypair::new(),
    ];
    for intruder in &intruders {
        let ix = f.set_ops_key_ix(D, intruder.pubkey(), intruder.pubkey());
        f.assert_rejected_unchanged(ix, &[intruder], UnknotError::Unauthorized, &[]);
    }
    assert_eq!(f.member_account(D).ops_key, thief.pubkey());

    let fresh = Keypair::new();
    let fresh_key = fresh.pubkey();
    f.set_ops_key(D, fresh).assert_success();
    assert_eq!(f.member_account(D).ops_key, fresh_key);

    // Accepting L's fake invoice in D's name.
    let ix = f.accept_invoice_ix(f.invoices[fake].address, d_member, thief.pubkey());
    f.assert_rejected_unchanged(ix, &[&thief], UnknotError::NotDebtor, &[]);
    // Issuing an invoice as D to M.
    let mut ix = f.create_invoice_ix(D, M, "THIEF-1", 9_000 * EUR, T0 - DAY);
    ix.accounts[0].pubkey = thief.pubkey();
    let address = ix.accounts[5].pubkey;
    f.assert_rejected_unchanged(ix, &[&thief], UnknotError::Unauthorized, &[address]);
    // Taking the key back.
    let ix = f.set_ops_key_ix(D, thief.pubkey(), thief.pubkey());
    f.assert_rejected_unchanged(ix, &[&thief], UnknotError::Unauthorized, &[]);
    // Depositing as D in an open round.
    f.open_round(1).assert_success();
    let mut ix = f.deposit_ix(1, D, 0, None);
    ix.accounts[0].pubkey = thief.pubkey();
    f.assert_rejected_unchanged(ix, &[&thief], UnknotError::Unauthorized, &[]);

    // D's new key deposits and accepts a genuine invoice.
    f.deposit(1, D, 0).assert_success();
    let genuine = f.add_invoice(M, D, "GENUINE-1", 1_000 * EUR, T0 - DAY);
    f.accept_invoice(genuine).assert_success();
    assert_eq!(f.invoice_account(genuine).status, InvoiceStatus::Accepted);
    assert_eq!(f.invoice_account(fake).status, InvoiceStatus::Created);
}

/// Row 13: taking another seller's invoice address. S1 is about to register
/// INV-S1-500 to M at PDA("inv", cluster, S1's Member, inv_key). L, an insider
/// with a valid ops key, can name S1's Member (then L's key is not S1's ops
/// key: Unauthorized) or its own Member with S1's address (then the address
/// does not match the seeds: Anchor's ConstraintSeeds); a stranger signing for
/// S1 fares no better. L's own invoice with the same number lands at another
/// address, and S1 registers its invoice as planned.
#[test]
fn test_invoice_squat_rejected() {
    attack_row(13);
    let mut f = Fixture::with_members();
    let number = "INV-S1-500";
    let victim = invoice_pda(&f.cluster, &f.members[S1].address, &inv_key(number, 2026));
    let l_ops = f.members[L].ops.insecure_clone();

    for signer in [l_ops.insecure_clone(), Keypair::new()] {
        let mut ix = f.create_invoice_ix(S1, M, number, 48_000 * EUR, T0 - DAY);
        ix.accounts[0].pubkey = signer.pubkey();
        assert_eq!(ix.accounts[5].pubkey, victim);
        f.assert_rejected_unchanged(ix, &[&signer], UnknotError::Unauthorized, &[victim]);
    }

    let mut ix = f.create_invoice_ix(L, M, number, 48_000 * EUR, T0 - DAY);
    ix.accounts[5].pubkey = victim;
    f.assert_rejected_unchanged_by(ix, &[&l_ops], &[victim], |r| {
        assert_anchor_error(r, anchor_lang::error::ErrorCode::ConstraintSeeds)
    });
    assert!(f.svm.get_account(&victim).is_none());

    let ix = f.create_invoice_ix(L, M, number, 48_000 * EUR, T0 - DAY);
    let l_address = ix.accounts[5].pubkey;
    assert_ne!(l_address, victim);
    f.send(&[ix], &[&l_ops]).assert_success();

    let i = f.add_invoice(S1, M, number, 48_000 * EUR, T0 - DAY);
    assert_eq!(f.invoices[i].address, victim);
    f.accept_invoice(i).assert_success();
    let inv = f.invoice_account(i);
    assert_eq!(
        (inv.seller, inv.debtor, inv.amount),
        (f.members[S1].address, f.members[M].address, 48_000 * EUR)
    );
}

/// A Token-2022 mint with the PermanentDelegate extension (its delegate could
/// move tokens out of any account of that mint, a round vault included),
/// built by the real Token-2022 program.
fn permanent_delegate_mint(f: &mut Fixture, delegate: &Pubkey) -> Pubkey {
    let mint = Keypair::new();
    let len = ExtensionType::try_calculate_account_len::<Mint>(&[ExtensionType::PermanentDelegate])
        .unwrap();
    let lamports = f.svm.minimum_balance_for_rent_exemption(len);
    let ixs = [
        system_instruction::create_account(
            &f.payer.pubkey(),
            &mint.pubkey(),
            lamports,
            len as u64,
            &token_2022::ID,
        ),
        token_2022_ix::initialize_permanent_delegate(&token_2022::ID, &mint.pubkey(), delegate)
            .unwrap(),
        token_2022_ix::initialize_mint2(
            &token_2022::ID,
            &mint.pubkey(),
            &f.mint_authority.pubkey(),
            None,
            DECIMALS,
        )
        .unwrap(),
    ];
    f.send(&ixs, &[&mint]).assert_success();
    assert!(f.svm.get_account(&mint.pubkey()).unwrap().data.len() > MINT_LEN);
    mint.pubkey()
}

const MINT_LEN: usize = unknot::constants::MINT_LEN;

/// Creates `owner`'s SPL token account for `mint` (the relayer pays).
fn create_ata(f: &mut Fixture, owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    let create = associated_token::spl_associated_token_account::instruction::create_associated_token_account_idempotent(
        &f.payer.pubkey(),
        owner,
        mint,
        &anchor_spl::token::ID,
    );
    f.send(&[create], &[]).assert_success();
    ata(owner, mint)
}

/// init_cluster for cluster id 99 of the fixture's operator.
fn init_cluster_99_ix(f: &Fixture, mint: Pubkey, token_program: Pubkey) -> (Instruction, Pubkey) {
    let cluster = cluster_pda(&f.operator.pubkey(), 99);
    let ix = ix(
        unknot::accounts::InitCluster {
            operator: f.operator.pubkey(),
            payer: f.payer.pubkey(),
            cluster,
            mint,
            token_program,
            system_program: system_program::ID,
        },
        unknot::instruction::InitCluster {
            cluster_id: 99,
            eligibility_delay_s: ELIGIBILITY_DELAY,
            min_window_s: MIN_WINDOW,
        },
    );
    (ix, cluster)
}

/// Row 16, mint and vault: another real mint. The cluster's mint is fixed at
/// init_cluster, which refuses a Token-2022 mint with extensions (here a
/// permanent delegate). open_round, deposit_budget and claim take the mint,
/// the vault and the payout account only at the addresses derived from the
/// cluster's mint: a second SPL mint with the same decimals, the round's ATA
/// for that mint (created in advance) and a payout ATA for it are rejected.
#[test]
fn test_wrong_mint_rejected() {
    attack_row(16);
    let mut f = Fixture::with_accepted_invoices();
    f.warp(ELIGIBILITY_DELAY);
    let operator = f.operator.insecure_clone();
    let attacker = Keypair::new();

    let ext_mint = permanent_delegate_mint(&mut f, &attacker.pubkey());
    let (ix, cluster_99) = init_cluster_99_ix(&f, ext_mint, token_2022::ID);
    f.assert_rejected_unchanged(ix, &[&operator], UnknotError::UnsupportedMint, &[cluster_99]);

    let other_mint = f.other_mint();
    let (round, vault) = (f.round(1), f.vault(1));
    let other_vault = create_ata(&mut f, &round, &other_mint);

    // open_round: OpenRound accounts 4 = mint, 6 = vault.
    for (k, key, e) in [
        (4, other_mint, UnknotError::UnsupportedMint),
        (6, other_vault, UnknotError::BadVault),
    ] {
        let mut ix = f.open_round_ix(1);
        ix.accounts[k].pubkey = key;
        f.assert_rejected_unchanged(ix, &[&operator], e, &[round, other_vault]);
    }
    f.open_round(1).assert_success();

    // deposit_budget with M's tokens of the other mint: DepositBudget accounts
    // 6 = vault, 7 = source, 8 = mint.
    let m_ops = f.members[M].ops.insecure_clone();
    let m_source = f.fund_ops(M, 100 * EUR);
    let m_other = create_ata(&mut f, &m_ops.pubkey(), &other_mint);
    litesvm_token::MintTo::new(&mut f.svm, &f.mint_authority, &other_mint, &m_other, 100 * EUR)
        .send()
        .unwrap();
    let cases = [
        (vec![(7, m_other), (8, other_mint)], UnknotError::UnsupportedMint),
        (vec![(6, other_vault), (7, m_other), (8, other_mint)], UnknotError::BadVault),
        (vec![(6, other_vault)], UnknotError::BadVault),
    ];
    for (swaps, e) in cases {
        let mut ix = f.deposit_ix(1, M, 100 * EUR, Some(m_source));
        for (k, key) in swaps {
            ix.accounts[k].pubkey = key;
        }
        f.assert_rejected_unchanged(ix, &[&m_ops], e, &[other_vault, m_source, m_other]);
    }
    for m in 0..5 {
        let amount = if m == M { 100 * EUR } else { 0 };
        f.deposit(1, m, amount).assert_success();
    }
    f.warp(FUNDING_WINDOW);
    let args = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &args).assert_success();

    // claim: Claim accounts 0 = destination, 6 = vault, 7 = mint.
    let payout_owner = f.members[M].admin.pubkey();
    let payout_other = create_ata(&mut f, &payout_owner, &other_mint);
    for (k, key, e) in [
        (7, other_mint, UnknotError::UnsupportedMint),
        (6, other_vault, UnknotError::BadVault),
        (0, payout_other, UnknotError::WrongPayoutAccount),
    ] {
        let mut ix = f.claim_ix(1, M, f.payout_ata(M));
        ix.accounts[k].pubkey = key;
        f.assert_rejected_unchanged(ix, &[], e, &[other_vault, payout_other]);
    }
    f.claim(1, M).assert_success();
    assert_eq!(f.token_balance(&f.payout_ata(M)), 100 * EUR);
    assert_eq!(f.token_balance(&vault), 0);
    assert_eq!(f.token_balance(&other_vault), 0);
    assert_eq!(f.token_balance(&m_other), 100 * EUR);
}

/// Row 16, programs: a fake token program. If the program accepted one, claim
/// would hand it the round PDA's signature (and it could move the vault's
/// tokens anywhere), and deposit_budget would book a transfer that never
/// happened. The fake here is a real executable program at another address.
/// init_cluster, open_round, deposit_budget and claim reject it with
/// InvalidTokenProgram (Token-2022 for an SPL mint as well); a fake associated
/// token program, which would receive the relayer's signature, fails Anchor's
/// program id check.
#[test]
fn test_fake_token_program_rejected() {
    attack_row(16);
    let mut f = Fixture::with_accepted_invoices();
    f.warp(ELIGIBILITY_DELAY);
    let fake = Keypair::new().pubkey();
    f.svm.add_program(fake, &program_bytes()).unwrap();
    let operator = f.operator.insecure_clone();

    // A "mint" owned by the fake program, and the real mint with Token-2022.
    let fake_mint = Keypair::new();
    let create = system_instruction::create_account(
        &f.payer.pubkey(),
        &fake_mint.pubkey(),
        f.svm.minimum_balance_for_rent_exemption(MINT_LEN),
        MINT_LEN as u64,
        &fake,
    );
    f.send(&[create], &[&fake_mint]).assert_success();
    for (mint, program) in [(fake_mint.pubkey(), fake), (f.mint, fake), (f.mint, token_2022::ID)] {
        let (ix, cluster_99) = init_cluster_99_ix(&f, mint, program);
        f.assert_rejected_unchanged(ix, &[&operator], UnknotError::InvalidTokenProgram, &[cluster_99]);
    }

    // open_round: OpenRound accounts 5 = token_program, 7 = associated_token_program.
    let (round, vault) = (f.round(1), f.vault(1));
    let mut ix = f.open_round_ix(1);
    ix.accounts[5].pubkey = fake;
    f.assert_rejected_unchanged(ix, &[&operator], UnknotError::InvalidTokenProgram, &[round, vault]);
    let mut ix = f.open_round_ix(1);
    ix.accounts[7].pubkey = fake;
    f.assert_rejected_unchanged_by(ix, &[&operator], &[round, vault], |r| {
        assert_anchor_error(r, anchor_lang::error::ErrorCode::InvalidProgramId)
    });
    f.open_round(1).assert_success();

    // deposit_budget: DepositBudget account 9 = token_program.
    let m_ops = f.members[M].ops.insecure_clone();
    let m_source = f.fund_ops(M, 100 * EUR);
    for program in [fake, token_2022::ID] {
        let mut ix = f.deposit_ix(1, M, 100 * EUR, Some(m_source));
        ix.accounts[9].pubkey = program;
        f.assert_rejected_unchanged(ix, &[&m_ops], UnknotError::InvalidTokenProgram, &[m_source]);
    }
    for m in 0..5 {
        let amount = if m == M { 100 * EUR } else { 0 };
        f.deposit(1, m, amount).assert_success();
    }
    f.warp(FUNDING_WINDOW);
    let args = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &args).assert_success();

    // claim: Claim accounts 8 = token_program, 9 = associated_token_program.
    for program in [fake, token_2022::ID] {
        let mut ix = f.claim_ix(1, M, f.payout_ata(M));
        ix.accounts[8].pubkey = program;
        f.assert_rejected_unchanged(ix, &[], UnknotError::InvalidTokenProgram, &[]);
    }
    let mut ix = f.claim_ix(1, M, f.payout_ata(M));
    ix.accounts[9].pubkey = fake;
    f.assert_rejected_unchanged_by(ix, &[], &[], |r| {
        assert_anchor_error(r, anchor_lang::error::ErrorCode::InvalidProgramId)
    });

    f.claim(1, M).assert_success();
    assert_eq!(f.token_balance(&f.payout_ata(M)), 100 * EUR);
    assert_eq!(f.token_balance(&vault), 0);
}

/// Row 18: lowering an invoice around a round. The solver's snapshot is the
/// reference Round 1 x vector, which closes L→D (EUR 3,000) in full. D, the
/// seller, then issues a EUR 1,000 credit note (reduce_invoice, SPEC #11)
/// before the round opens. While the round is in Funding a further reduction
/// fails with RoundAlreadyActive; the stale settlement fails with
/// ExceedsOutstanding and changes nothing, because x <= outstanding is checked
/// at settlement time. A settlement on the new amounts goes through.
#[test]
fn test_reduce_then_settle_fails_cleanly() {
    attack_row(18);
    let mut f = Fixture::with_accepted_invoices();
    let stale = f.demo_fills("round1");
    let l_d = f.inv(L, D);
    let l_d_address = f.invoices[l_d].address;
    assert_eq!(stale.iter().find(|x| x.invoice == l_d_address).unwrap().x, 3_000 * EUR);

    let result = f.reduce(l_d, 1_000 * EUR);
    result.assert_success();
    let event: InvoiceReduced = result.event().expect("InvoiceReduced event");
    assert_eq!(
        (event.invoice, event.amount, event.new_outstanding),
        (l_d_address, 1_000 * EUR, 2_000 * EUR)
    );
    let inv = f.invoice_account(l_d);
    assert_eq!((inv.amount, inv.outstanding), (3_000 * EUR, 2_000 * EUR));

    f.warp(ELIGIBILITY_DELAY);
    f.ready_round(1, &demo_budgets("round1"));

    let d = &f.members[D];
    let ix = f.reduce_ix(l_d, d.address, d.ops.pubkey(), 1_000 * EUR);
    let d_ops = d.ops.insecure_clone();
    f.assert_rejected_unchanged(ix, &[&d_ops], UnknotError::RoundAlreadyActive, &[]);

    let args = f.settle_args(1, &stale);
    f.assert_settle_rejected(1, &args, UnknotError::ExceedsOutstanding);

    // EUR 1,000 less around the cycle M→S1→S2→L→D→M.
    let mut fresh = stale.clone();
    for (debtor, seller) in [(M, S1), (S1, S2), (S2, L), (L, D), (D, M)] {
        let a = f.invoices[f.inv(debtor, seller)].address;
        fresh.iter_mut().find(|x| x.invoice == a).unwrap().x -= 1_000 * EUR;
    }
    let args = f.settle_args(1, &fresh);
    f.settle(1, &args).assert_success();
    assert_eq!(f.invoice_account(l_d).outstanding, 0);
    for m in 0..5 {
        assert_eq!(f.member_round_account(1, m).net, 0);
    }

    // With no round active, reductions work again.
    let m_s1 = f.inv(M, S1);
    let left = f.invoice_account(m_s1).outstanding;
    f.reduce(m_s1, left).assert_success();
    assert_eq!(f.invoice_account(m_s1).outstanding, 0);
}
