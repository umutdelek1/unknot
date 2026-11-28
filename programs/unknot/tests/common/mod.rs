//! Shared test fixture: a five-member cluster with the demo invoices from
//! reference-models/demo_expected.json, a 6-decimal SPL mint, a relayer that pays
//! all fees and rent, and helpers for the clock and for expected errors.
//!
//! settle_round arguments are built by `to_settle_args`, a line-by-line copy of
//! `toSettleArgs` in packages/solver/src/settle.ts, so the tests drive the
//! program with exactly the account order and leg indices the server will send.
//!
//! Uses LiteSVM directly (plan section 4.3 fallback): anchor-litesvm 0.4.0 runs on
//! LiteSVM 0.11, which cannot load SBPF v3 programs.

#![allow(dead_code)]

use std::collections::{BTreeSet, HashMap};

use anchor_lang::{
    prelude::Pubkey,
    solana_program::{
        clock::Clock,
        instruction::{AccountMeta, Instruction},
        system_program,
    },
    AccountDeserialize, AnchorDeserialize, Discriminator, InstructionData, ToAccountMetas,
};
use anchor_spl::{associated_token, token};
use base64::Engine;
use litesvm::{
    types::{TransactionMetadata, TransactionResult},
    LiteSVM,
};
use litesvm_token::{CreateMint, MintTo};
use sha2::{Digest, Sha256};
use solana_keypair::Keypair;
use solana_message::{v0, Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;
use unknot::{
    constants::*,
    errors::UnknotError,
    events::{Claimed, RoundSettled},
    instructions::Leg,
    state::{Cluster, Invoice, Member, MemberRound, Round},
};

/// 2026-11-27 00:00:00 UTC, the start of the test clock.
pub const T0: i64 = 1_795_737_600;
pub const DAY: i64 = 86_400;
pub const ELIGIBILITY_DELAY: i64 = 15;
pub const MIN_WINDOW: i64 = 15;
pub const FUNDING_WINDOW: i64 = 30;
pub const SETTLE_WINDOW: i64 = 600;
/// One euro in 6-decimal base units.
pub const EUR: u64 = 1_000_000;
pub const DECIMALS: u8 = 6;

pub const MEMBER_CODES: [&str; 5] = ["M", "S1", "S2", "L", "D"];
/// Indices of the demo members in `Fixture::members` (same order as MEMBER_CODES).
pub const M: usize = 0;
pub const S1: usize = 1;
pub const S2: usize = 2;
pub const L: usize = 3;
pub const D: usize = 4;

/// Largest serialized transaction (bytes).
pub const PACKET_DATA_SIZE: usize = 1232;
/// Compute budget program (SetComputeUnitLimit / SetComputeUnitPrice).
pub const COMPUTE_BUDGET_ID: Pubkey =
    Pubkey::from_str_const("ComputeBudget111111111111111111111111111111");
/// Priority fee the server adds to settle_round on devnet (micro-lamports per CU).
pub const SETTLE_CU_PRICE: u64 = 10_000;

pub fn program_bytes() -> Vec<u8> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/unknot.so");
    std::fs::read(path).expect("run `anchor build` before `cargo test`")
}

pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

pub fn padded<const N: usize>(s: &str) -> [u8; N] {
    let mut out = [0u8; N];
    out[..s.len()].copy_from_slice(s.as_bytes());
    out
}

/// inv_key = sha256(normalized invoice number || 0x00 || year as ASCII digits).
pub fn inv_key(number: &str, year: u32) -> [u8; 32] {
    sha256(&[number.as_bytes(), &[0u8], year.to_string().as_bytes()])
}

pub fn cluster_pda(operator: &Pubkey, cluster_id: u64) -> Pubkey {
    Pubkey::find_program_address(
        &[CLUSTER_SEED, operator.as_ref(), &cluster_id.to_le_bytes()],
        &unknot::ID,
    )
    .0
}

pub fn member_pda(cluster: &Pubkey, vat_hash: &[u8; 32]) -> Pubkey {
    Pubkey::find_program_address(&[MEMBER_SEED, cluster.as_ref(), vat_hash], &unknot::ID).0
}

pub fn invoice_pda(cluster: &Pubkey, seller: &Pubkey, key: &[u8; 32]) -> Pubkey {
    Pubkey::find_program_address(
        &[INVOICE_SEED, cluster.as_ref(), seller.as_ref(), key],
        &unknot::ID,
    )
    .0
}

pub fn round_pda(cluster: &Pubkey, id: u64) -> Pubkey {
    Pubkey::find_program_address(
        &[ROUND_SEED, cluster.as_ref(), &id.to_le_bytes()],
        &unknot::ID,
    )
    .0
}

pub fn member_round_pda(round: &Pubkey, member: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[MEMBER_ROUND_SEED, round.as_ref(), member.as_ref()],
        &unknot::ID,
    )
    .0
}

pub fn ata(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    ata_for(owner, mint, &token::ID)
}

/// ATA of `owner` for `mint` under `token_program` (SPL Token or Token-2022).
pub fn ata_for(owner: &Pubkey, mint: &Pubkey, token_program: &Pubkey) -> Pubkey {
    associated_token::get_associated_token_address_with_program_id(owner, mint, token_program)
}

/// A mint without extensions (82 bytes) owned by `token_program`, with
/// `authority` as payer and mint authority.
pub fn create_plain_mint(svm: &mut LiteSVM, authority: &Keypair, token_program: &Pubkey) -> Pubkey {
    use anchor_spl::token_2022::spl_token_2022::instruction::initialize_mint2;
    let mint = Keypair::new();
    let len = unknot::constants::MINT_LEN;
    let ixs = [
        anchor_lang::solana_program::system_instruction::create_account(
            &authority.pubkey(),
            &mint.pubkey(),
            svm.minimum_balance_for_rent_exemption(len),
            len as u64,
            token_program,
        ),
        initialize_mint2(token_program, &mint.pubkey(), &authority.pubkey(), None, DECIMALS).unwrap(),
    ];
    let message = Message::new_with_blockhash(&ixs, Some(&authority.pubkey()), &svm.latest_blockhash());
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(message), &[authority, &mint]).unwrap();
    TxResult(svm.send_transaction(tx)).assert_success();
    mint.pubkey()
}

pub fn ix<A: ToAccountMetas, D: InstructionData>(accounts: A, data: D) -> Instruction {
    Instruction {
        program_id: unknot::ID,
        accounts: accounts.to_account_metas(None),
        data: data.data(),
    }
}

/// Result of one transaction.
pub struct TxResult(pub TransactionResult);

impl TxResult {
    pub fn assert_success(&self) -> &TransactionMetadata {
        match &self.0 {
            Ok(meta) => meta,
            Err(e) => panic!(
                "transaction failed: {:?}\nlogs:\n{}",
                e.err,
                e.meta.logs.join("\n")
            ),
        }
    }

    pub fn error(&self) -> Option<String> {
        self.0.as_ref().err().map(|e| format!("{:?}", e.err))
    }

    pub fn logs(&self) -> &[String] {
        match &self.0 {
            Ok(meta) => &meta.logs,
            Err(e) => &e.meta.logs,
        }
    }

    /// Compute units of the whole transaction.
    pub fn total_cu(&self) -> u64 {
        match &self.0 {
            Ok(meta) => meta.compute_units_consumed,
            Err(e) => e.meta.compute_units_consumed,
        }
    }

    /// Compute units the unknot program used (its "consumed N of M" log line).
    pub fn program_cu(&self) -> u64 {
        let prefix = format!("Program {} consumed ", unknot::ID);
        self.logs()
            .iter()
            .find_map(|l| l.strip_prefix(&prefix))
            .and_then(|rest| rest.split_whitespace().next())
            .and_then(|n| n.parse().ok())
            .expect("program consumption log line")
    }

    /// The RoundSettled event, decoded from the "Program data:" log line.
    pub fn round_settled(&self) -> Option<RoundSettled> {
        self.event::<RoundSettled>()
    }

    /// The Claimed event.
    pub fn claimed(&self) -> Option<Claimed> {
        self.event::<Claimed>()
    }

    /// The first event of type `E` in the "Program data:" log lines.
    pub fn event<E: Discriminator + AnchorDeserialize>(&self) -> Option<E> {
        self.logs()
            .iter()
            .filter_map(|l| l.strip_prefix("Program data: "))
            .find_map(|b64| {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(b64)
                    .ok()?;
                let body = bytes.strip_prefix(E::DISCRIMINATOR)?;
                E::try_from_slice(body).ok()
            })
    }
}

pub struct TestMember {
    pub code: &'static str,
    pub name: String,
    pub vat: String,
    pub vat_hash: [u8; 32],
    pub admin: Keypair,
    pub ops: Keypair,
    pub address: Pubkey,
}

pub struct DemoInvoice {
    pub id: usize,
    pub number: String,
    pub debtor: usize,
    pub seller: usize,
    pub amount: u64,
    pub days_overdue: i64,
    pub due_ts: i64,
    pub address: Pubkey,
}

pub struct Fixture {
    pub svm: LiteSVM,
    /// Pays every fee and every rent (the relayer).
    pub payer: Keypair,
    pub operator: Keypair,
    pub solver: Keypair,
    pub mint_authority: Keypair,
    pub mint: Pubkey,
    /// Token program of `mint`: SPL Token, or Token-2022 for a mint without extensions.
    pub token_program: Pubkey,
    pub cluster_id: u64,
    pub cluster: Pubkey,
    pub members: Vec<TestMember>,
    pub invoices: Vec<DemoInvoice>,
}

impl Fixture {
    /// Program deployed, clock at T0, mint created. No cluster yet.
    pub fn bare() -> Self {
        Self::bare_with(token::ID)
    }

    /// Like `bare`, with the mint owned by `token_program` (no extensions).
    pub fn bare_with(token_program: Pubkey) -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program(unknot::ID, &program_bytes())
            .expect("load program");
        set_clock(&mut svm, T0);
        let payer = Keypair::new();
        let operator = Keypair::new();
        let solver = Keypair::new();
        let mint_authority = Keypair::new();
        svm.airdrop(&payer.pubkey(), 100_000_000_000).unwrap();
        svm.airdrop(&mint_authority.pubkey(), 1_000_000_000)
            .unwrap();
        let mint = if token_program == token::ID {
            CreateMint::new(&mut svm, &mint_authority)
                .decimals(DECIMALS)
                .send()
                .unwrap()
        } else {
            create_plain_mint(&mut svm, &mint_authority, &token_program)
        };
        let cluster_id = 1;
        let cluster = cluster_pda(&operator.pubkey(), cluster_id);
        Self {
            svm,
            payer,
            operator,
            solver,
            mint_authority,
            mint,
            token_program,
            cluster_id,
            cluster,
            members: Vec::new(),
            invoices: Vec::new(),
        }
    }

    /// Cluster with five active members; no invoices.
    pub fn with_members() -> Self {
        Self::with_members_on(token::ID)
    }

    /// `with_members` with the mint owned by `token_program`.
    pub fn with_members_on(token_program: Pubkey) -> Self {
        let mut f = Self::bare_with(token_program);
        f.init_cluster().assert_success();
        f.add_demo_members();
        f
    }

    /// Registers the five demo members (M, S1, S2, L, D) in `self.cluster`.
    pub fn add_demo_members(&mut self) {
        for (n, code) in MEMBER_CODES.iter().enumerate() {
            self.add_test_member(code, n as u64);
        }
    }

    /// Registers one member; `n` selects a distinct VAT number. Returns its index.
    pub fn add_test_member(&mut self, code: &'static str, n: u64) -> usize {
        let vat = format!("BE0{:09}", 100_000_001 + n * 111_111);
        let vat_hash = sha256(&[vat.as_bytes()]);
        self.members.push(TestMember {
            code,
            name: format!("Fictional {code} BV"),
            address: member_pda(&self.cluster, &vat_hash),
            vat_hash,
            vat,
            admin: Keypair::new(),
            ops: Keypair::new(),
        });
        let i = self.members.len() - 1;
        self.add_member(i).assert_success();
        i
    }

    /// Cluster, five members and the ten demo invoices, all accepted.
    pub fn with_accepted_invoices() -> Self {
        Self::with_accepted_invoices_on(token::ID)
    }

    /// `with_accepted_invoices` with the mint owned by `token_program`.
    pub fn with_accepted_invoices_on(token_program: Pubkey) -> Self {
        let mut f = Self::with_members_on(token_program);
        f.load_demo_invoices();
        for i in 0..f.invoices.len() {
            f.create_invoice(i).assert_success();
            f.accept_invoice(i).assert_success();
        }
        f
    }

    // ---- clock -------------------------------------------------------------

    pub fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }

    pub fn warp(&mut self, seconds: i64) {
        let t = self.now() + seconds;
        set_clock(&mut self.svm, t);
    }

    // ---- sending -----------------------------------------------------------

    /// Sends one transaction; the payer (relayer) is always the fee payer.
    pub fn send(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> TxResult {
        let mut all: Vec<&Keypair> = vec![&self.payer];
        for s in signers {
            if s.pubkey() != self.payer.pubkey() && !all.iter().any(|a| a.pubkey() == s.pubkey()) {
                all.push(s);
            }
        }
        // Identical transactions would be rejected as already processed.
        self.svm.expire_blockhash();
        let message = Message::new_with_blockhash(
            ixs,
            Some(&self.payer.pubkey()),
            &self.svm.latest_blockhash(),
        );
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(message), all.as_slice())
            .unwrap();
        TxResult(self.svm.send_transaction(tx))
    }

    /// Sends one transaction with `fee_payer` as its only signer and fee payer.
    pub fn send_paid_by(&mut self, fee_payer: &Keypair, ixs: &[Instruction]) -> TxResult {
        self.svm.expire_blockhash();
        let message = Message::new_with_blockhash(
            ixs,
            Some(&fee_payer.pubkey()),
            &self.svm.latest_blockhash(),
        );
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(message), &[fee_payer])
            .unwrap();
        TxResult(self.svm.send_transaction(tx))
    }

    /// Another mint with the same decimals (for wrong-mint checks).
    pub fn other_mint(&mut self) -> Pubkey {
        CreateMint::new(&mut self.svm, &self.mint_authority)
            .decimals(DECIMALS)
            .send()
            .unwrap()
    }

    // ---- instructions ------------------------------------------------------

    pub fn init_cluster_ix(
        &self,
        mint: Pubkey,
        token_program: Pubkey,
        delay: i64,
        min_window: i64,
    ) -> Instruction {
        ix(
            unknot::accounts::InitCluster {
                operator: self.operator.pubkey(),
                payer: self.payer.pubkey(),
                cluster: self.cluster,
                mint,
                token_program,
                system_program: system_program::ID,
            },
            unknot::instruction::InitCluster {
                cluster_id: self.cluster_id,
                eligibility_delay_s: delay,
                min_window_s: min_window,
            },
        )
    }

    pub fn init_cluster(&mut self) -> TxResult {
        let ix = self.init_cluster_ix(self.mint, self.token_program, ELIGIBILITY_DELAY, MIN_WINDOW);
        let op = self.operator.insecure_clone();
        self.send(&[ix], &[&op])
    }

    pub fn add_member_ix(&self, i: usize) -> Instruction {
        let m = &self.members[i];
        ix(
            unknot::accounts::AddMember {
                operator: self.operator.pubkey(),
                admin: m.admin.pubkey(),
                payer: self.payer.pubkey(),
                cluster: self.cluster,
                member: m.address,
                system_program: system_program::ID,
            },
            unknot::instruction::AddMember {
                vat_hash: m.vat_hash,
                name: padded::<32>(&m.name),
                vat: padded::<16>(&m.vat),
                ops_key: m.ops.pubkey(),
                payout_owner: m.admin.pubkey(),
            },
        )
    }

    pub fn add_member(&mut self, i: usize) -> TxResult {
        let ix = self.add_member_ix(i);
        let op = self.operator.insecure_clone();
        let admin = self.members[i].admin.insecure_clone();
        self.send(&[ix], &[&op, &admin])
    }

    pub fn load_demo_invoices(&mut self) {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../reference-models/demo_expected.json"
        );
        let json: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let codes: Vec<String> = json["members"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        assert_eq!(codes, MEMBER_CODES, "member order in demo_expected.json");
        let index = |c: &str| codes.iter().position(|x| x == c).unwrap();
        for inv in json["invoices"].as_array().unwrap() {
            let id = inv["id"].as_u64().unwrap() as usize;
            let seller = index(inv["creditor"].as_str().unwrap());
            let number = format!("INV-2026-{:03}", id + 1);
            let address = invoice_pda(
                &self.cluster,
                &self.members[seller].address,
                &inv_key(&number, 2026),
            );
            let days_overdue = inv["days_overdue"].as_i64().unwrap();
            self.invoices.push(DemoInvoice {
                id,
                number,
                debtor: index(inv["debtor"].as_str().unwrap()),
                seller,
                amount: inv["amount_eur"].as_u64().unwrap() * EUR,
                days_overdue,
                // Due date at 00:00 UTC, `days_overdue` days before T0.
                due_ts: T0 - days_overdue * DAY,
                address,
            });
        }
    }

    pub fn due_ts(&self, i: usize) -> i64 {
        self.invoices[i].due_ts
    }

    /// Creates (does not accept) one more invoice and appends it to `invoices`.
    pub fn add_invoice(
        &mut self,
        seller: usize,
        debtor: usize,
        number: &str,
        amount: u64,
        due_ts: i64,
    ) -> usize {
        let address = invoice_pda(
            &self.cluster,
            &self.members[seller].address,
            &inv_key(number, 2026),
        );
        self.invoices.push(DemoInvoice {
            id: self.invoices.len(),
            number: number.to_string(),
            debtor,
            seller,
            amount,
            days_overdue: (T0 - due_ts).div_euclid(DAY),
            due_ts,
            address,
        });
        let i = self.invoices.len() - 1;
        self.create_invoice(i).assert_success();
        i
    }

    /// Index of the invoice from `debtor` to `seller` (unique in the demo data).
    pub fn inv(&self, debtor: usize, seller: usize) -> usize {
        self.invoices
            .iter()
            .position(|v| v.debtor == debtor && v.seller == seller)
            .expect("invoice between these members")
    }

    pub fn create_invoice_ix(
        &self,
        seller: usize,
        debtor: usize,
        number: &str,
        amount: u64,
        due_ts: i64,
    ) -> Instruction {
        let key = inv_key(number, 2026);
        let s = &self.members[seller];
        ix(
            unknot::accounts::CreateInvoice {
                seller_ops: s.ops.pubkey(),
                payer: self.payer.pubkey(),
                cluster: self.cluster,
                seller: s.address,
                debtor: self.members[debtor].address,
                invoice: invoice_pda(&self.cluster, &s.address, &key),
                system_program: system_program::ID,
            },
            unknot::instruction::CreateInvoice {
                inv_key: key,
                amount,
                due_ts,
                ubl_hash: sha256(&[number.as_bytes(), b"-ubl"]),
            },
        )
    }

    pub fn create_invoice(&mut self, i: usize) -> TxResult {
        let inv = &self.invoices[i];
        let ix = self.create_invoice_ix(
            inv.seller,
            inv.debtor,
            &inv.number,
            inv.amount,
            self.due_ts(i),
        );
        let ops = self.members[inv.seller].ops.insecure_clone();
        self.send(&[ix], &[&ops])
    }

    pub fn accept_invoice_ix(
        &self,
        invoice: Pubkey,
        debtor_member: Pubkey,
        signer: Pubkey,
    ) -> Instruction {
        ix(
            unknot::accounts::AcceptInvoice {
                debtor_ops: signer,
                debtor: debtor_member,
                invoice,
            },
            unknot::instruction::AcceptInvoice {},
        )
    }

    pub fn accept_invoice(&mut self, i: usize) -> TxResult {
        let inv = &self.invoices[i];
        let d = &self.members[inv.debtor];
        let ix = self.accept_invoice_ix(inv.address, d.address, d.ops.pubkey());
        let ops = d.ops.insecure_clone();
        self.send(&[ix], &[&ops])
    }

    pub fn round(&self, id: u64) -> Pubkey {
        round_pda(&self.cluster, id)
    }

    pub fn vault(&self, id: u64) -> Pubkey {
        self.token_ata(&self.round(id))
    }

    /// ATA of `owner` for the cluster mint under the cluster's token program.
    pub fn token_ata(&self, owner: &Pubkey) -> Pubkey {
        ata_for(owner, &self.mint, &self.token_program)
    }

    pub fn open_round_ix(&self, id: u64) -> Instruction {
        self.open_round_ix_with(id, FUNDING_WINDOW, SETTLE_WINDOW)
    }

    pub fn open_round_ix_with(
        &self,
        id: u64,
        funding_window_s: i64,
        settle_window_s: i64,
    ) -> Instruction {
        let round = self.round(id);
        ix(
            unknot::accounts::OpenRound {
                operator: self.operator.pubkey(),
                payer: self.payer.pubkey(),
                cluster: self.cluster,
                round,
                mint: self.mint,
                token_program: self.token_program,
                vault: self.token_ata(&round),
                associated_token_program: associated_token::ID,
                system_program: system_program::ID,
            },
            unknot::instruction::OpenRound {
                solver: self.solver.pubkey(),
                funding_window_s,
                settle_window_s,
            },
        )
    }

    pub fn open_round(&mut self, id: u64) -> TxResult {
        let ix = self.open_round_ix(id);
        let op = self.operator.insecure_clone();
        self.send(&[ix], &[&op])
    }

    pub fn deposit_ix(
        &self,
        round_id: u64,
        member: usize,
        amount: u64,
        source: Option<Pubkey>,
    ) -> Instruction {
        let round = self.round(round_id);
        let m = &self.members[member];
        ix(
            unknot::accounts::DepositBudget {
                ops: m.ops.pubkey(),
                payer: self.payer.pubkey(),
                round,
                cluster: self.cluster,
                member: m.address,
                member_round: member_round_pda(&round, &m.address),
                vault: self.token_ata(&round),
                source,
                mint: self.mint,
                token_program: self.token_program,
                system_program: system_program::ID,
            },
            unknot::instruction::DepositBudget { amount },
        )
    }

    pub fn deposit(&mut self, round_id: u64, member: usize, amount: u64) -> TxResult {
        let source = (amount > 0).then(|| self.token_ata(&self.members[member].ops.pubkey()));
        let ix = self.deposit_ix(round_id, member, amount, source);
        let ops = self.members[member].ops.insecure_clone();
        self.send(&[ix], &[&ops])
    }

    /// Creates the ops key's token account (the relayer pays) and mints `amount` to it.
    pub fn fund_ops(&mut self, member: usize, amount: u64) -> Pubkey {
        let owner = self.members[member].ops.pubkey();
        let create = associated_token::spl_associated_token_account::instruction::create_associated_token_account_idempotent(
            &self.payer.pubkey(),
            &owner,
            &self.mint,
            &self.token_program,
        );
        self.send(&[create], &[]).assert_success();
        let account = self.token_ata(&owner);
        if amount > 0 {
            if self.token_program == token::ID {
                MintTo::new(
                    &mut self.svm,
                    &self.mint_authority,
                    &self.mint,
                    &account,
                    amount,
                )
                .send()
                .unwrap();
            } else {
                // litesvm-token's MintTo only builds SPL Token instructions.
                let mint_to = anchor_spl::token_2022::spl_token_2022::instruction::mint_to_checked(
                    &self.token_program,
                    &self.mint,
                    &account,
                    &self.mint_authority.pubkey(),
                    &[],
                    amount,
                    DECIMALS,
                )
                .unwrap();
                let authority = self.mint_authority.insecure_clone();
                self.send(&[mint_to], &[&authority]).assert_success();
            }
        }
        account
    }

    /// A token account (owned by the token program, but not a mint).
    pub fn fund_ops_raw(&mut self) -> Pubkey {
        self.fund_ops_raw_for(&Keypair::new().pubkey())
    }

    /// Creates `owner`'s (empty) token account for the cluster mint.
    pub fn fund_ops_raw_for(&mut self, owner: &Pubkey) -> Pubkey {
        let create = associated_token::spl_associated_token_account::instruction::create_associated_token_account_idempotent(
            &self.payer.pubkey(),
            owner,
            &self.mint,
            &self.token_program,
        );
        self.send(&[create], &[]).assert_success();
        self.token_ata(owner)
    }

    /// Opens round `id`, lets every member deposit `budgets[m]` (0 needs no token
    /// account) and waits out the funding window: the round is ready to settle.
    pub fn ready_round(&mut self, id: u64, budgets: &[u64]) {
        self.open_round(id).assert_success();
        for (m, &amount) in budgets.iter().enumerate() {
            if amount > 0 {
                self.fund_ops(m, amount);
            }
            self.deposit(id, m, amount).assert_success();
        }
        self.warp(FUNDING_WINDOW);
    }

    /// Demo Round 1, ready to settle: invoices accepted at T0, round opened
    /// exactly one eligibility delay later (accepted_at + delay == cutoff), the
    /// reference budgets (all 0) deposited, funding window over.
    pub fn demo_round1_ready() -> Self {
        let mut f = Self::with_accepted_invoices();
        f.warp(ELIGIBILITY_DELAY);
        let budgets = demo_budgets("round1");
        f.ready_round(1, &budgets);
        f
    }

    /// Round 1 settled with the reference x values; Round 2 opened, funded with
    /// the reference budgets and past its funding deadline.
    pub fn demo_round2_ready() -> Self {
        let mut f = Self::demo_round1_ready();
        let args = f.settle_args(1, &f.demo_fills("round1"));
        f.settle(1, &args).assert_success();
        let budgets = demo_budgets("round2");
        f.ready_round(2, &budgets);
        f
    }

    /// x values of a demo round ("round1" or "round2") from demo_expected.json.
    /// Each x_eur > 0 is matched to this fixture's invoice by (debtor, creditor,
    /// amount), as reference-models/README.md asks. Plan 4.2: the legs come from
    /// the JSON, not from the solver, so the two stay independent.
    pub fn demo_fills(&self, round: &str) -> Vec<Fill> {
        let json = demo_json();
        let code = |v: &serde_json::Value| {
            MEMBER_CODES
                .iter()
                .position(|c| *c == v.as_str().unwrap())
                .unwrap()
        };
        let xs = json[round]["x_eur"].as_array().unwrap();
        json["invoices"]
            .as_array()
            .unwrap()
            .iter()
            .zip(xs)
            .filter(|(_, x)| x.as_u64().unwrap() > 0)
            .map(|(inv, x)| {
                let (d, s) = (code(&inv["debtor"]), code(&inv["creditor"]));
                let amount = inv["amount_eur"].as_u64().unwrap() * EUR;
                let i = self
                    .invoices
                    .iter()
                    .position(|v| v.debtor == d && v.seller == s && v.amount == amount)
                    .expect("demo invoice in fixture");
                Fill {
                    invoice: self.invoices[i].address,
                    x: x.as_u64().unwrap() * EUR,
                }
            })
            .collect()
    }

    /// The fixture's invoices as the solver sees them.
    pub fn settle_invoices(&self) -> Vec<SettleInvoice> {
        self.invoices
            .iter()
            .map(|v| SettleInvoice {
                address: v.address,
                debtor: self.members[v.debtor].address,
                seller: self.members[v.seller].address,
            })
            .collect()
    }

    /// settle_round arguments for `fills` in round `round_id`, built by
    /// `to_settle_args` with MemberRound = PDA("mr", round, member).
    pub fn settle_args(&self, round_id: u64, fills: &[Fill]) -> SettleArgs {
        let round = self.round(round_id);
        to_settle_args(fills, &self.settle_invoices(), |m| {
            member_round_pda(&round, m)
        })
    }

    pub fn settle_ix(&self, round_id: u64, args: &SettleArgs) -> Instruction {
        self.settle_ix_as(round_id, args, self.solver.pubkey())
    }

    /// settle_round with `solver` in the solver position (for attack tests).
    pub fn settle_ix_as(&self, round_id: u64, args: &SettleArgs, solver: Pubkey) -> Instruction {
        let mut accounts = unknot::accounts::SettleRound {
            solver,
            cluster: self.cluster,
            round: self.round(round_id),
        }
        .to_account_metas(None);
        accounts.extend(
            args.member_rounds
                .iter()
                .chain(&args.invoices)
                .map(|a| AccountMeta::new(*a, false)),
        );
        Instruction {
            program_id: unknot::ID,
            accounts,
            data: unknot::instruction::SettleRound {
                legs: args.legs.clone(),
            }
            .data(),
        }
    }

    /// Settles in a plain transaction signed by the round's solver.
    pub fn settle(&mut self, round_id: u64, args: &SettleArgs) -> TxResult {
        let ix = self.settle_ix(round_id, args);
        let solver = self.solver.insecure_clone();
        self.send(&[ix], &[&solver])
    }

    /// The settle transaction in the server's format (plan section 2): v0
    /// message without a lookup table, the relayer pays the fee, the solver
    /// signs, SetComputeUnitLimit and SetComputeUnitPrice come first.
    pub fn settle_tx(&mut self, round_id: u64, args: &SettleArgs, cu_limit: u32) -> VersionedTransaction {
        let mut ixs = compute_budget_ixs(cu_limit, SETTLE_CU_PRICE).to_vec();
        ixs.push(self.settle_ix(round_id, args));
        let solver = self.solver.insecure_clone();
        self.v0_tx(&ixs, &[&solver])
    }

    /// Sends the settlement the way the server will: simulate once to measure,
    /// then send with SetComputeUnitLimit(measured x 1.3) (plan section 2).
    pub fn settle_as_server(&mut self, round_id: u64, args: &SettleArgs) -> SettleReport {
        let probe = self.settle_tx(round_id, args, 1_400_000);
        let measured = TxResult(
            self.svm
                .simulate_transaction(probe)
                .map(|info| info.meta),
        );
        measured.assert_success();
        let cu_limit = u32::try_from(measured.total_cu() * 13)
            .unwrap()
            .div_ceil(10);
        let tx = self.settle_tx(round_id, args, cu_limit);
        let tx_bytes = wire_size(&tx);
        let signatures = tx.signatures.len();
        let VersionedMessage::V0(message) = &tx.message else {
            unreachable!()
        };
        let static_keys = message.account_keys.len();
        let result = TxResult(self.svm.send_transaction(tx));
        result.assert_success();
        SettleReport {
            invoices: args.invoices.len(),
            member_rounds: args.member_rounds.len(),
            signatures,
            static_keys,
            tx_bytes,
            program_cu: result.program_cu(),
            total_cu: result.total_cu(),
            cu_limit,
            result,
        }
    }

    /// Builds and signs a v0 transaction (no lookup table); the relayer pays.
    pub fn v0_tx(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> VersionedTransaction {
        let mut all: Vec<&Keypair> = vec![&self.payer];
        for s in signers {
            if !all.iter().any(|a| a.pubkey() == s.pubkey()) {
                all.push(s);
            }
        }
        self.svm.expire_blockhash();
        let message = v0::Message::try_compile(
            &self.payer.pubkey(),
            ixs,
            &[],
            self.svm.latest_blockhash(),
        )
        .unwrap();
        VersionedTransaction::try_new(VersionedMessage::V0(message), all.as_slice()).unwrap()
    }

    /// Payout account of member `m`: ATA(payout_owner, mint). The fixture
    /// registers each member with its admin key as payout owner.
    pub fn payout_ata(&self, m: usize) -> Pubkey {
        self.token_ata(&self.members[m].admin.pubkey())
    }

    pub fn claim_ix(&self, round_id: u64, member: usize, destination: Pubkey) -> Instruction {
        let round = self.round(round_id);
        let m = &self.members[member];
        ix(
            unknot::accounts::Claim {
                destination,
                member: m.address,
                payout_owner: m.admin.pubkey(),
                cluster: self.cluster,
                round,
                member_round: member_round_pda(&round, &m.address),
                vault: self.token_ata(&round),
                mint: self.mint,
                token_program: self.token_program,
                associated_token_program: associated_token::ID,
                payer: self.payer.pubkey(),
                system_program: system_program::ID,
            },
            unknot::instruction::Claim {},
        )
    }

    /// Claims member `member`'s share to its payout account. Only the relayer
    /// signs: anyone may trigger a claim.
    pub fn claim(&mut self, round_id: u64, member: usize) -> TxResult {
        let ix = self.claim_ix(round_id, member, self.payout_ata(member));
        self.send(&[ix], &[])
    }

    pub fn abort_ix(&self, round_id: u64, caller: Pubkey) -> Instruction {
        ix(
            unknot::accounts::AbortRound {
                caller,
                cluster: self.cluster,
                round: self.round(round_id),
            },
            unknot::instruction::AbortRound {},
        )
    }

    pub fn abort(&mut self, round_id: u64, caller: &Keypair) -> TxResult {
        let ix = self.abort_ix(round_id, caller.pubkey());
        self.send(&[ix], &[caller])
    }

    pub fn veto_ix(&self, invoice: usize, debtor_member: Pubkey, signer: Pubkey) -> Instruction {
        ix(
            unknot::accounts::VetoInvoice {
                debtor_admin: signer,
                debtor: debtor_member,
                invoice: self.invoices[invoice].address,
                cluster: self.cluster,
            },
            unknot::instruction::VetoInvoice {},
        )
    }

    /// The debtor's admin vetoes invoice `i`.
    pub fn veto(&mut self, i: usize) -> TxResult {
        let d = &self.members[self.invoices[i].debtor];
        let ix = self.veto_ix(i, d.address, d.admin.pubkey());
        let admin = d.admin.insecure_clone();
        self.send(&[ix], &[&admin])
    }

    pub fn reduce_ix(
        &self,
        invoice: usize,
        seller_member: Pubkey,
        signer: Pubkey,
        amount: u64,
    ) -> Instruction {
        ix(
            unknot::accounts::ReduceInvoice {
                seller_ops: signer,
                seller: seller_member,
                invoice: self.invoices[invoice].address,
                cluster: self.cluster,
            },
            unknot::instruction::ReduceInvoice { amount },
        )
    }

    /// The seller's ops key reduces invoice `i` by `amount`.
    pub fn reduce(&mut self, i: usize, amount: u64) -> TxResult {
        let s = &self.members[self.invoices[i].seller];
        let ix = self.reduce_ix(i, s.address, s.ops.pubkey(), amount);
        let ops = s.ops.insecure_clone();
        self.send(&[ix], &[&ops])
    }

    pub fn set_ops_key_ix(&self, member: usize, signer: Pubkey, new_ops_key: Pubkey) -> Instruction {
        ix(
            unknot::accounts::SetOpsKey {
                admin: signer,
                member: self.members[member].address,
            },
            unknot::instruction::SetOpsKey { new_ops_key },
        )
    }

    /// Member `m`'s admin replaces its ops key with `new_ops`; the fixture
    /// signs with the new key from then on.
    pub fn set_ops_key(&mut self, m: usize, new_ops: Keypair) -> TxResult {
        let admin = self.members[m].admin.insecure_clone();
        let ix = self.set_ops_key_ix(m, admin.pubkey(), new_ops.pubkey());
        let result = self.send(&[ix], &[&admin]);
        if result.error().is_none() {
            self.members[m].ops = new_ops;
        }
        result
    }

    /// Overwrites member `m`'s status in place (there is no set_member_status
    /// instruction yet; SPEC #14 is Could).
    pub fn force_member_status(&mut self, m: usize, status: unknot::state::MemberStatus) {
        let address = self.members[m].address;
        let mut member = self.member_account(m);
        member.status = status;
        let mut account = self.svm.get_account(&address).expect("member exists");
        let mut data = Vec::with_capacity(account.data.len());
        anchor_lang::AccountSerialize::try_serialize(&member, &mut data).unwrap();
        assert_eq!(data.len(), account.data.len());
        account.data = data;
        self.svm.set_account(address, account).unwrap();
    }

    /// Every program account, vault and payout account of this cluster the
    /// tests look at.
    pub fn watch_list(&self) -> Vec<Pubkey> {
        let rounds = self.cluster_account().round_counter;
        let mut v = vec![self.cluster];
        for id in 1..=rounds {
            let round = self.round(id);
            v.push(round);
            v.push(self.vault(id));
            v.extend(
                self.members
                    .iter()
                    .map(|m| member_round_pda(&round, &m.address)),
            );
        }
        v.extend(self.members.iter().map(|m| m.address));
        v.extend((0..self.members.len()).map(|m| self.payout_ata(m)));
        v.extend(self.invoices.iter().map(|i| i.address));
        v
    }

    /// Sends `ix`, expects error `e`, and checks that every watched account (and
    /// `extra`) is byte-for-byte what it was before.
    pub fn assert_rejected_unchanged(
        &mut self,
        ix: Instruction,
        signers: &[&Keypair],
        e: UnknotError,
        extra: &[Pubkey],
    ) {
        self.assert_rejected_unchanged_by(ix, signers, extra, |r| assert_unknot_error(r, e));
    }

    /// Like `assert_rejected_unchanged`, with any check of the failed result;
    /// `check` returns the error's name. Prints an attack-matrix line once the
    /// error and the unchanged accounts are confirmed.
    pub fn assert_rejected_unchanged_by(
        &mut self,
        ix: Instruction,
        signers: &[&Keypair],
        extra: &[Pubkey],
        check: impl FnOnce(&TxResult) -> String,
    ) {
        let mut watch = self.watch_list();
        watch.extend_from_slice(extra);
        let before = self.snapshot(&watch);
        let result = self.send(&[ix], signers);
        assert!(result.error().is_some(), "transaction was expected to fail");
        let error = check(&result);
        assert_eq!(
            self.snapshot(&watch),
            before,
            "a rejected transaction changed an account"
        );
        matrix_line("rejected", &error);
    }

    /// assert_rejected_unchanged for a settlement signed by the round's solver.
    pub fn assert_settle_rejected(&mut self, round_id: u64, args: &SettleArgs, e: UnknotError) {
        let ix = self.settle_ix(round_id, args);
        let solver = self.solver.insecure_clone();
        self.assert_rejected_unchanged(ix, &[&solver], e, &[]);
    }

    /// A second cluster of the same operator (cluster_id + 1) with its own five
    /// members and the ten demo invoices, created and accepted now. Returns the
    /// cluster and its invoices; this fixture's own cluster, members and invoices
    /// are restored afterwards.
    pub fn other_cluster(&mut self) -> (Pubkey, Vec<Pubkey>) {
        let saved = (
            self.cluster_id,
            self.cluster,
            std::mem::take(&mut self.members),
            std::mem::take(&mut self.invoices),
        );
        self.cluster_id = saved.0 + 1;
        self.cluster = cluster_pda(&self.operator.pubkey(), self.cluster_id);
        self.init_cluster().assert_success();
        self.add_demo_members();
        self.load_demo_invoices();
        for i in 0..self.invoices.len() {
            self.create_invoice(i).assert_success();
            self.accept_invoice(i).assert_success();
        }
        let out = (
            self.cluster,
            self.invoices.iter().map(|i| i.address).collect(),
        );
        (self.cluster_id, self.cluster, self.members, self.invoices) = saved;
        out
    }

    // ---- reading -----------------------------------------------------------

    pub fn account<T: AccountDeserialize>(&self, address: &Pubkey) -> T {
        let acc = self.svm.get_account(address).expect("account exists");
        T::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }

    pub fn cluster_account(&self) -> Cluster {
        self.account(&self.cluster)
    }

    pub fn member_account(&self, i: usize) -> Member {
        self.account(&self.members[i].address)
    }

    pub fn invoice_account(&self, i: usize) -> Invoice {
        self.account(&self.invoices[i].address)
    }

    pub fn round_account(&self, id: u64) -> Round {
        self.account(&self.round(id))
    }

    pub fn member_round_account(&self, round_id: u64, member: usize) -> MemberRound {
        self.account(&member_round_pda(
            &self.round(round_id),
            &self.members[member].address,
        ))
    }

    pub fn token_balance(&self, account: &Pubkey) -> u64 {
        let data = self
            .svm
            .get_account(account)
            .expect("token account exists")
            .data;
        u64::from_le_bytes(data[64..72].try_into().unwrap())
    }

    /// Lamports and data of each account, to show that a rejected transaction
    /// changed nothing.
    pub fn snapshot(&self, accounts: &[Pubkey]) -> Vec<Option<(u64, Vec<u8>)>> {
        accounts
            .iter()
            .map(|a| self.svm.get_account(a).map(|acc| (acc.lamports, acc.data)))
            .collect()
    }
}

pub fn set_clock(svm: &mut LiteSVM, unix_timestamp: i64) {
    let mut clock = svm.get_sysvar::<Clock>();
    clock.unix_timestamp = unix_timestamp;
    svm.set_sysvar::<Clock>(&clock);
}

pub fn error_code(e: UnknotError) -> u32 {
    anchor_lang::error::ERROR_CODE_OFFSET + e as u32
}

/// Asserts that the transaction failed with the given program error (by code and
/// by name). Returns the error name for the attack-matrix report.
pub fn assert_unknot_error(result: &TxResult, e: UnknotError) -> String {
    let code = error_code(e);
    let name = format!("{e:?}");
    let err = result.error().unwrap_or_default();
    assert!(
        err.contains(&format!("Custom({code})"))
            && result
                .logs()
                .iter()
                .any(|l| l.contains(&format!("Error Code: {name}."))),
        "expected {name} ({code}), got {err:?}\nlogs:\n{}",
        result.logs().join("\n")
    );
    name
}

/// Asserts one of Anchor's own errors (e.g. ConstraintSeeds), by code and name.
/// Returns "<name> (Anchor)" for the attack-matrix report.
pub fn assert_anchor_error(result: &TxResult, e: anchor_lang::error::ErrorCode) -> String {
    let code = u32::from(e);
    let name = format!("{e:?}");
    let err = result.error().unwrap_or_default();
    assert!(
        err.contains(&format!("Custom({code})"))
            && result
                .logs()
                .iter()
                .any(|l| l.contains(&format!("Error Code: {name}."))),
        "expected {name} ({code}), got {err:?}\nlogs:\n{}",
        result.logs().join("\n")
    );
    format!("{name} (Anchor)")
}

/// Asserts the System Program's "account already in use" error (custom error 0),
/// which the UI shows as DuplicateInvoice (plan section 1.5).
pub fn assert_already_in_use(result: &TxResult) -> String {
    let err = result.error().unwrap_or_default();
    assert!(
        err.contains("Custom(0)") && result.logs().iter().any(|l| l.contains("already in use")),
        "expected System Program 'already in use', got {err:?}\nlogs:\n{}",
        result.logs().join("\n")
    );
    "AccountAlreadyInUse (System)".to_string()
}

// ---- attack-matrix report (scripts/attack-matrix.ts) ---------------------------
//
// Tests print one `[attack-matrix] test=<name> <key>=<value>` line per fact;
// scripts/attack-matrix.ts reads them from `cargo test -p unknot -- --nocapture`
// and builds docs/attack-matrix.md. libtest runs each test in a thread named
// after the test, so the name needs no repeating.

fn current_test() -> String {
    let name = std::thread::current()
        .name()
        .unwrap_or_default()
        .rsplit("::")
        .next()
        .unwrap_or_default()
        .to_string();
    assert!(
        name.starts_with("test_"),
        "attack-matrix markers need libtest's per-test thread names, got {name:?}"
    );
    name
}

fn matrix_line(key: &str, value: &str) {
    println!("[attack-matrix] test={} {key}={value}", current_test());
}

/// Declares that the running test covers row `row` of the SPEC's attack -> test matrix.
pub fn attack_row(row: u8) {
    matrix_line("row", &row.to_string());
}

/// Records an operation that must succeed for the row to hold (liveness rows).
pub fn matrix_liveness(what: &str) {
    matrix_line("liveness", what);
}

// ---- settle_round arguments (packages/solver/src/settle.ts) -------------------

/// An invoice as `toSettleArgs` needs it (`SolverInvoice` without amounts).
#[derive(Clone, Copy, Debug)]
pub struct SettleInvoice {
    pub address: Pubkey,
    /// Debtor Member account.
    pub debtor: Pubkey,
    /// Seller Member account.
    pub seller: Pubkey,
}

/// One solver fill: x is set off on `invoice` (6-decimal base units, > 0).
#[derive(Clone, Copy, Debug)]
pub struct Fill {
    pub invoice: Pubkey,
    pub x: u64,
}

/// `SettleArgs` of packages/solver: remaining_accounts and instruction data.
#[derive(Clone, Debug, PartialEq)]
pub struct SettleArgs {
    /// MemberRound addresses for remaining_accounts, ascending by address bytes.
    pub member_rounds: Vec<Pubkey>,
    /// Invoice addresses for remaining_accounts, ascending by address bytes.
    pub invoices: Vec<Pubkey>,
    /// One leg per entry of `invoices`, same order.
    pub legs: Vec<Leg>,
}

/// Copy of `toSettleArgs` (packages/solver/src/settle.ts), step for step: fills
/// sorted by invoice address; one MemberRound per member a fill touches;
/// MemberRounds sorted by address; each leg indexes the debtor's and the
/// seller's MemberRound. `Pubkey`'s order is raw bytes, like `compareAddresses`.
pub fn to_settle_args(
    fills: &[Fill],
    invoices: &[SettleInvoice],
    member_round: impl Fn(&Pubkey) -> Pubkey,
) -> SettleArgs {
    let by_address: HashMap<Pubkey, &SettleInvoice> =
        invoices.iter().map(|inv| (inv.address, inv)).collect();
    let mut fills = fills.to_vec();
    fills.sort_by(|a, b| a.invoice.cmp(&b.invoice));

    let mut mr_of: HashMap<Pubkey, Pubkey> = HashMap::new(); // member -> MemberRound
    for f in &fills {
        let inv = by_address
            .get(&f.invoice)
            .unwrap_or_else(|| panic!("fill references unknown invoice {}", f.invoice));
        for m in [inv.debtor, inv.seller] {
            mr_of.entry(m).or_insert_with(|| member_round(&m));
        }
    }
    let member_rounds: Vec<Pubkey> = mr_of
        .values()
        .copied()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    assert_eq!(
        member_rounds.len(),
        mr_of.len(),
        "two members map to the same MemberRound"
    );
    let pos: HashMap<Pubkey, u8> = member_rounds
        .iter()
        .enumerate()
        .map(|(i, a)| (*a, u8::try_from(i).unwrap()))
        .collect();

    let legs = fills
        .iter()
        .map(|f| {
            let inv = by_address[&f.invoice];
            Leg {
                debtor_mr: pos[&mr_of[&inv.debtor]],
                seller_mr: pos[&mr_of[&inv.seller]],
                x: f.x,
            }
        })
        .collect();
    SettleArgs {
        member_rounds,
        invoices: fills.iter().map(|f| f.invoice).collect(),
        legs,
    }
}

/// Budgets of a demo round in MEMBER_CODES order, base units.
pub fn demo_budgets(round: &str) -> Vec<u64> {
    demo_eur_by_member(round, "budgets_eur")
}

/// Claims (budget + net) of a demo round in MEMBER_CODES order, base units.
pub fn demo_claims(round: &str) -> Vec<u64> {
    demo_eur_by_member(round, "claims_eur")
}

fn demo_eur_by_member(round: &str, field: &str) -> Vec<u64> {
    let json = demo_json();
    MEMBER_CODES
        .iter()
        .map(|c| json[round][field][c].as_u64().unwrap() * EUR)
        .collect()
}

pub fn demo_json() -> serde_json::Value {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../reference-models/demo_expected.json"
    );
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

// ---- transaction format ----------------------------------------------------

/// SetComputeUnitLimit and SetComputeUnitPrice.
pub fn compute_budget_ixs(cu_limit: u32, micro_lamports: u64) -> [Instruction; 2] {
    let ix = |tag: u8, value: &[u8]| Instruction {
        program_id: COMPUTE_BUDGET_ID,
        accounts: vec![],
        data: [&[tag][..], value].concat(),
    };
    [
        ix(2, &cu_limit.to_le_bytes()),
        ix(3, &micro_lamports.to_le_bytes()),
    ]
}

/// Serialized size of a v0 transaction, from the wire format: short-vec
/// signatures, version prefix, 3-byte header, short-vec keys, blockhash,
/// short-vec instructions (program index, short-vec accounts, short-vec data),
/// short-vec lookup tables.
pub fn wire_size(tx: &VersionedTransaction) -> usize {
    fn short_vec(n: usize) -> usize {
        match n {
            0..=0x7f => 1,
            0x80..=0x3fff => 2,
            _ => 3,
        }
    }
    let VersionedMessage::V0(m) = &tx.message else {
        panic!("v0 message expected")
    };
    let mut n = short_vec(tx.signatures.len()) + 64 * tx.signatures.len();
    n += 1 + 3 + short_vec(m.account_keys.len()) + 32 * m.account_keys.len() + 32;
    n += short_vec(m.instructions.len());
    for ix in &m.instructions {
        n += 1 + short_vec(ix.accounts.len()) + ix.accounts.len();
        n += short_vec(ix.data.len()) + ix.data.len();
    }
    n += short_vec(m.address_table_lookups.len());
    for l in &m.address_table_lookups {
        n += 32 + short_vec(l.writable_indexes.len()) + l.writable_indexes.len();
        n += short_vec(l.readonly_indexes.len()) + l.readonly_indexes.len();
    }
    n
}

/// What a settle_round sent in the server's format cost.
pub struct SettleReport {
    pub invoices: usize,
    pub member_rounds: usize,
    pub signatures: usize,
    pub static_keys: usize,
    pub tx_bytes: usize,
    /// CU of the unknot program alone.
    pub program_cu: u64,
    /// CU of the whole transaction (incl. the two ComputeBudget instructions).
    pub total_cu: u64,
    /// SetComputeUnitLimit sent: ceil(measured total x 1.3).
    pub cu_limit: u32,
    pub result: TxResult,
}

impl SettleReport {
    pub fn print(&self, label: &str) {
        println!(
            "settle_round [{label}]: {} invoices, {} MemberRounds | tx {} bytes of {PACKET_DATA_SIZE} \
             (v0, no lookup table, {} signatures, {} static keys, SetComputeUnitLimit + \
             SetComputeUnitPrice) | unknot program {} CU, transaction {} CU, limit sent {}",
            self.invoices,
            self.member_rounds,
            self.tx_bytes,
            self.signatures,
            self.static_keys,
            self.program_cu,
            self.total_cu,
            self.cu_limit
        );
    }
}
