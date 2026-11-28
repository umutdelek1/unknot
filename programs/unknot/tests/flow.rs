//! Happy path: cluster, five members, the ten demo invoices created and
//! accepted, a round opened, budgets deposited (0 and > 0), and the two demo
//! rounds settled in one transaction each, checked against
//! reference-models/demo_expected.json. Also the settle_round size and CU
//! measurements for plan section 2.

mod common;

use anchor_lang::prelude::Pubkey;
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

/// Checks a settled round against its arguments: state, totals, the outstanding
/// amount of every invoice, and the RoundSettled event (x and prior outstanding
/// per invoice, in address order).
fn assert_settled(f: &Fixture, round_id: u64, args: &SettleArgs, before: &[u64], report: &SettleReport, closed: u64) {
    let round = f.round_account(round_id);
    assert_eq!(round.state, RoundState::Settled);
    assert_eq!(round.total_x, closed);
    assert_eq!(f.cluster_account().active_round, 0);
    let legs_x: u64 = args.legs.iter().map(|l| l.x).sum();
    assert_eq!(legs_x, closed);

    let x_of = |a: &Pubkey| {
        args.invoices
            .iter()
            .position(|v| v == a)
            .map_or(0, |k| args.legs[k].x)
    };
    for (i, inv) in f.invoices.iter().enumerate() {
        assert_eq!(
            f.invoice_account(i).outstanding,
            before[i] - x_of(&inv.address),
            "outstanding of {}",
            inv.number
        );
    }

    let event = report.result.round_settled().expect("RoundSettled event");
    assert_eq!(event.round, f.round(round_id));
    assert_eq!(event.total_x, closed);
    let expected: Vec<(Pubkey, u64, u64)> = args
        .invoices
        .iter()
        .zip(&args.legs)
        .map(|(a, leg)| {
            let i = f.invoices.iter().position(|v| v.address == *a).unwrap();
            (*a, leg.x, before[i])
        })
        .collect();
    let got: Vec<(Pubkey, u64, u64)> = event
        .invoices
        .iter()
        .map(|s| (s.invoice, s.x, s.prev_outstanding))
        .collect();
    assert_eq!(got, expected);
}

fn outstanding(f: &Fixture) -> Vec<u64> {
    (0..f.invoices.len())
        .map(|i| f.invoice_account(i).outstanding)
        .collect()
}

fn eur(json: &serde_json::Value, round: &str, field: &str) -> u64 {
    json[round][field].as_u64().unwrap() * EUR
}

/// Demo Round 1 (docs/SPEC.md "Sonuçlar", demo_expected.json round1): all
/// budgets 0, EUR 33,000 closed in one transaction, every net 0, no cash.
#[test]
fn test_demo_round1_matches_reference() {
    let json = demo_json();
    let mut f = Fixture::demo_round1_ready();
    let before = outstanding(&f);

    let args = f.settle_args(1, &f.demo_fills("round1"));
    let report = f.settle_as_server(1, &args);
    report.print("demo round 1");

    assert_eq!(report.invoices as u64, json["round1"]["invoices_touched"].as_u64().unwrap());
    assert_settled(&f, 1, &args, &before, &report, eur(&json, "round1", "closed_eur"));
    let (budgets, claims) = (demo_budgets("round1"), demo_claims("round1"));
    for m in 0..5 {
        let mr = f.member_round_account(1, m);
        assert_eq!(mr.budget, budgets[m]);
        assert_eq!(mr.net, 0, "net of {}", MEMBER_CODES[m]);
        assert_eq!(i128::from(mr.budget) + mr.net, i128::from(claims[m]));
        assert!(!mr.claimed);
    }
    assert_eq!(f.token_balance(&f.vault(1)), 0, "no cash in a cashless round");
    assert!(report.tx_bytes <= PACKET_DATA_SIZE);
}

/// Demo Round 2 (demo_expected.json round2): budgets M 8,500, S1 1,200, S2 450,
/// L 0, D 6,450; EUR 37,900 closed with EUR 15,400 of cash; every net equals
/// claim - budget (S1 claims 3,100, L 13,500, the others 0). Then every member
/// claims and the vault ends at 0.
#[test]
fn test_demo_round2_matches_reference() {
    let json = demo_json();
    let mut f = Fixture::demo_round2_ready();
    let before = outstanding(&f);

    let args = f.settle_args(2, &f.demo_fills("round2"));
    let report = f.settle_as_server(2, &args);
    report.print("demo round 2");

    assert_eq!(report.invoices as u64, json["round2"]["invoices_touched"].as_u64().unwrap());
    assert_settled(&f, 2, &args, &before, &report, eur(&json, "round2", "closed_eur"));
    let (budgets, claims) = (demo_budgets("round2"), demo_claims("round2"));
    let (mut cash_used, mut vault_out) = (0i128, 0i128);
    for m in 0..5 {
        let mr = f.member_round_account(2, m);
        assert_eq!(mr.budget, budgets[m]);
        assert_eq!(
            mr.net,
            i128::from(claims[m]) - i128::from(budgets[m]),
            "net of {}",
            MEMBER_CODES[m]
        );
        assert!(mr.net >= -i128::from(mr.budget));
        cash_used += mr.net.max(0);
        vault_out += i128::from(mr.budget) + mr.net;
    }
    let vault_in = eur(&json, "round2", "vault_in_eur");
    assert_eq!(cash_used, i128::from(eur(&json, "round2", "cash_used_eur")));
    assert_eq!(f.round_account(2).total_budget, vault_in);
    assert_eq!(f.token_balance(&f.vault(2)), vault_in);
    assert_eq!(vault_out, i128::from(eur(&json, "round2", "vault_out_eur")));
    assert_eq!(vault_out, i128::from(vault_in), "claims empty the vault exactly");

    // Both rounds: EUR 70,900 of 199,000 closed, 128,100 left.
    let total_closed = json["total_closed_eur"].as_u64().unwrap() * EUR;
    let left: u64 = outstanding(&f).iter().sum();
    assert_eq!(left, 199_000 * EUR - total_closed);
    assert_eq!(left, 128_100 * EUR);
    assert!(report.tx_bytes <= PACKET_DATA_SIZE);

    // Everyone claims (any order, anyone may trigger): S1 EUR 3,100 and
    // L EUR 13,500 into their payout accounts, the other three 0 with no
    // account opened. What went into the vault comes out, to the cent.
    assert_eq!((claims[S1], claims[L]), (3_100 * EUR, 13_500 * EUR));
    assert_eq!(f.token_balance(&f.vault(2)), 16_600 * EUR);
    let mut paid = 0u64;
    for m in [L, M, S1, D, S2] {
        let result = f.claim(2, m);
        result.assert_success();
        let event = result.claimed().expect("Claimed event");
        assert_eq!(
            (event.round, event.member, event.amount),
            (f.round(2), f.members[m].address, claims[m]),
            "claim of {}",
            MEMBER_CODES[m]
        );
        assert!(f.member_round_account(2, m).claimed);
        if claims[m] > 0 {
            assert_eq!(f.token_balance(&f.payout_ata(m)), claims[m]);
        } else {
            assert!(f.svm.get_account(&f.payout_ata(m)).is_none());
        }
        paid += event.amount;
    }
    assert_eq!(paid, vault_in);
    assert_eq!(f.token_balance(&f.vault(2)), 0, "the vault is empty after all claims");
}

/// Plan 4.3 `test_token2022_no_ext_ok`: the whole flow on a Token-2022 mint
/// without extensions (CLAUDE.md: SPL Token, or Token-2022 only when the mint
/// has no extensions). Both demo rounds: init_cluster pins Token-2022, open_round
/// creates a 170-byte Token-2022 vault (165 + the ImmutableOwner extension the
/// ATA program adds), deposits and claims use transfer_checked through
/// token_interface, and the totals match demo_expected.json to the cent.
#[test]
fn test_token2022_no_ext_ok() {
    let token_2022 = anchor_spl::token_2022::ID;
    let json = demo_json();
    let mut f = Fixture::with_accepted_invoices_on(token_2022);
    let mint = f.svm.get_account(&f.mint).expect("mint");
    assert_eq!((mint.owner, mint.data.len()), (token_2022, 82), "Token-2022 mint without extensions");
    let cluster = f.cluster_account();
    assert_eq!((cluster.mint, cluster.token_program), (f.mint, token_2022));

    // Round 1: cashless, EUR 33,000 closed.
    f.warp(ELIGIBILITY_DELAY);
    f.ready_round(1, &demo_budgets("round1"));
    let vault1 = f.svm.get_account(&f.vault(1)).expect("vault of round 1");
    assert_eq!((vault1.owner, vault1.data.len()), (token_2022, 170));
    let args1 = f.settle_args(1, &f.demo_fills("round1"));
    f.settle(1, &args1).assert_success();
    assert_eq!(f.round_account(1).total_x, eur(&json, "round1", "closed_eur"));

    // Round 2: EUR 16,600 of budgets go into the vault and come out as claims.
    let budgets = demo_budgets("round2");
    f.ready_round(2, &budgets);
    let vault_in = eur(&json, "round2", "vault_in_eur");
    assert_eq!(f.token_balance(&f.vault(2)), vault_in);
    let args2 = f.settle_args(2, &f.demo_fills("round2"));
    f.settle(2, &args2).assert_success();
    let round2 = f.round_account(2);
    assert_eq!(round2.state, RoundState::Settled);
    assert_eq!(round2.total_x, eur(&json, "round2", "closed_eur"));

    let claims = demo_claims("round2");
    let mut paid = 0u64;
    for m in [L, M, S1, D, S2] {
        let result = f.claim(2, m);
        result.assert_success();
        let amount = result.claimed().expect("Claimed event").amount;
        assert_eq!(amount, claims[m], "claim of {}", MEMBER_CODES[m]);
        let payout = f.payout_ata(m);
        if amount > 0 {
            let account = f.svm.get_account(&payout).expect("payout ATA");
            assert_eq!((account.owner, account.data.len()), (token_2022, 170));
            assert_eq!(f.token_balance(&payout), amount);
        } else {
            assert!(f.svm.get_account(&payout).is_none(), "amount 0 opens no ATA");
        }
        paid += amount;
    }
    assert_eq!(paid, vault_in);
    assert_eq!(f.token_balance(&f.vault(2)), 0, "the vault is empty after all claims");
}

/// Largest settle_round the program allows (plan sections 2 and 4.3): six
/// invoices between twelve different members, so twelve MemberRound accounts.
/// Prints its size and CU; both must stay within the limits.
#[test]
fn test_cu_settle_round() {
    let mut f = Fixture::with_members();
    for (k, code) in ["X1", "X2", "X3", "X4", "X5", "X6", "X7"].into_iter().enumerate() {
        f.add_test_member(code, 5 + k as u64);
    }
    assert_eq!(f.members.len(), 12);
    // Debtor 2k pays seller 2k + 1 from its budget.
    for k in 0..6 {
        let i = f.add_invoice(2 * k + 1, 2 * k, &format!("CU-{k}"), 1_000 * EUR, T0 - DAY);
        f.accept_invoice(i).assert_success();
    }
    f.warp(ELIGIBILITY_DELAY);
    let budgets: Vec<u64> = (0..12).map(|m| if m % 2 == 0 { 100 * EUR } else { 0 }).collect();
    f.ready_round(1, &budgets);

    let fills: Vec<Fill> = f
        .invoices
        .iter()
        .map(|inv| Fill { invoice: inv.address, x: 100 * EUR })
        .collect();
    let args = f.settle_args(1, &fills);
    assert_eq!((args.invoices.len(), args.member_rounds.len()), (6, 12));
    let report = f.settle_as_server(1, &args);
    report.print("largest: 6 invoices, 12 MemberRounds");

    assert!(report.tx_bytes <= PACKET_DATA_SIZE, "{} bytes", report.tx_bytes);
    assert!(report.program_cu < 100_000, "{} CU", report.program_cu);
    for m in 0..12 {
        let net = f.member_round_account(1, m).net;
        let expected = if m % 2 == 0 { -100 } else { 100 };
        assert_eq!(net, expected * i128::from(EUR));
    }
}

/// The Rust `to_settle_args` used by these tests and `toSettleArgs` in
/// packages/solver give the same remaining_accounts and legs for the same
/// program addresses, and the program accepts what `toSettleArgs` builds.
/// Runs the TypeScript source with Node >= 22.18 (type stripping); without
/// such a Node the test says so and passes.
#[test]
fn test_settle_args_match_solver_package() {
    let Some(node) = node_with_type_stripping() else {
        println!("skipped: needs Node >= 22.18 on PATH to run packages/solver");
        return;
    };
    let mut f = Fixture::demo_round1_ready();
    let invoices = f.settle_invoices();
    let mut cases = Vec::new();
    for (round_id, name) in [(1u64, "round1"), (2, "round2")] {
        let round = f.round(round_id);
        let fills = f.demo_fills(name);
        cases.push((round, fills));
    }
    let input = serde_json::Value::Array(
        cases
            .iter()
            .map(|(round, fills)| {
                serde_json::json!({
                    "fills": fills.iter().map(|x| serde_json::json!({
                        "invoice": x.invoice.to_string(), "x": x.x.to_string()
                    })).collect::<Vec<_>>(),
                    "invoices": invoices.iter().map(|i| serde_json::json!({
                        "address": i.address.to_string(),
                        "debtor": i.debtor.to_string(),
                        "seller": i.seller.to_string(),
                    })).collect::<Vec<_>>(),
                    "memberRounds": f.members.iter().map(|m| (
                        m.address.to_string(),
                        serde_json::Value::String(member_round_pda(round, &m.address).to_string()),
                    )).collect::<serde_json::Map<_, _>>(),
                })
            })
            .collect(),
    );
    let from_ts = run_to_settle_args(&node, &input);

    for ((round, fills), ts) in cases.iter().zip(&from_ts) {
        let rust = to_settle_args(fills, &invoices, |m| member_round_pda(round, m));
        assert_eq!(&rust, ts, "Rust copy and packages/solver disagree");
    }
    // What toSettleArgs built settles Round 1.
    f.settle(1, &from_ts[0]).assert_success();
    assert_eq!(f.round_account(1).state, RoundState::Settled);
}

fn node_with_type_stripping() -> Option<String> {
    let out = std::process::Command::new("node").arg("--version").output().ok()?;
    let v = String::from_utf8(out.stdout).ok()?;
    let mut parts = v.trim().trim_start_matches('v').split('.');
    let major: u32 = parts.next()?.parse().ok()?;
    let minor: u32 = parts.next()?.parse().ok()?;
    let ok = (major == 22 && minor >= 18) || (major == 23 && minor >= 6) || major >= 24;
    ok.then(|| "node".to_string())
}

/// Feeds `input` to `toSettleArgs` from packages/solver/src/settle.ts.
fn run_to_settle_args(node: &str, input: &serde_json::Value) -> Vec<SettleArgs> {
    use std::io::Write;
    const SCRIPT: &str = r#"
const { toSettleArgs } = await import(process.argv[1]);
let input = "";
for await (const chunk of process.stdin) input += chunk;
const out = JSON.parse(input).map((c) => {
  const result = {
    fills: c.fills.map((f) => ({ invoice: f.invoice, x: BigInt(f.x) })),
    nets: {}, closed: 0n, cashUsed: 0n, objective: 0n,
  };
  const invoices = c.invoices.map((i) => ({ ...i, outstanding: 0n, daysOverdue: 0 }));
  const a = toSettleArgs(result, invoices, (m) => c.memberRounds[m]);
  return {
    memberRounds: a.memberRounds,
    invoices: a.invoices,
    legs: a.legs.map((l) => [l.debtorMrIndex, l.sellerMrIndex, l.x.toString()]),
  };
});
process.stdout.write(JSON.stringify(out));
"#;
    let settle_ts = std::fs::canonicalize(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/solver/src/settle.ts"
    ))
    .unwrap();
    let mut child = std::process::Command::new(node)
        .args(["--input-type=module", "-e", SCRIPT])
        .arg(format!("file://{}", settle_ts.display()))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.to_string().as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(
        out.status.success(),
        "node failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let parsed: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    let key = |v: &serde_json::Value| v.as_str().unwrap().parse::<Pubkey>().unwrap();
    parsed
        .as_array()
        .unwrap()
        .iter()
        .map(|c| SettleArgs {
            member_rounds: c["memberRounds"].as_array().unwrap().iter().map(key).collect(),
            invoices: c["invoices"].as_array().unwrap().iter().map(key).collect(),
            legs: c["legs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|l| unknot::instructions::Leg {
                    debtor_mr: l[0].as_u64().unwrap() as u8,
                    seller_mr: l[1].as_u64().unwrap() as u8,
                    x: l[2].as_str().unwrap().parse().unwrap(),
                })
                .collect(),
        })
        .collect()
}
