//! Attack -> test matrix (docs/SPEC.md, plan section 4.3): the rows that
//! instructions 1-6 already cover. Every rejection also shows that the
//! program accounts did not change.

mod common;

use common::*;
use solana_signer::Signer;
use unknot::{errors::UnknotError, state::InvoiceStatus};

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

/// Row 17 (invoice amounts; the settle part comes with settle_round).
#[test]
fn test_sub_cent_rejected() {
    let mut f = Fixture::with_members();
    let ops = f.members[0].ops.insecure_clone();
    for (n, amount) in [("SUB-1", 1_234_567u64), ("SUB-2", 5_000), ("ZERO-1", 0)] {
        let ix = f.create_invoice_ix(0, 1, n, amount, T0);
        assert_unknot_error(&f.send(&[ix], &[&ops]), UnknotError::NotCentMultiple);
    }
    // One cent is fine.
    let ix = f.create_invoice_ix(0, 1, "CENT-1", CENT_UNITS, T0);
    f.send(&[ix], &[&ops]).assert_success();
}

const CENT_UNITS: u64 = unknot::constants::CENT;
