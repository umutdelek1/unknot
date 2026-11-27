//! Shared test fixture: a five-member cluster with the demo invoices from
//! reference-models/demo_expected.json, a 6-decimal SPL mint, a relayer that pays
//! all fees and rent, and helpers for the clock and for expected errors.
//!
//! Uses LiteSVM directly (plan section 4.3 fallback): anchor-litesvm 0.4.0 runs on
//! LiteSVM 0.11, which cannot load SBPF v3 programs.

#![allow(dead_code)]

use anchor_lang::{
    prelude::Pubkey,
    solana_program::{clock::Clock, instruction::Instruction, system_program},
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use anchor_spl::{associated_token, token};
use litesvm::{
    types::{TransactionMetadata, TransactionResult},
    LiteSVM,
};
use litesvm_token::{CreateMint, MintTo};
use sha2::{Digest, Sha256};
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;
use unknot::{
    constants::*,
    errors::UnknotError,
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
    associated_token::get_associated_token_address_with_program_id(owner, mint, &token::ID)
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
    pub cluster_id: u64,
    pub cluster: Pubkey,
    pub members: Vec<TestMember>,
    pub invoices: Vec<DemoInvoice>,
}

impl Fixture {
    /// Program deployed, clock at T0, mint created. No cluster yet.
    pub fn bare() -> Self {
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
        let mint = CreateMint::new(&mut svm, &mint_authority)
            .decimals(DECIMALS)
            .send()
            .unwrap();
        let cluster_id = 1;
        let cluster = cluster_pda(&operator.pubkey(), cluster_id);
        Self {
            svm,
            payer,
            operator,
            solver,
            mint_authority,
            mint,
            cluster_id,
            cluster,
            members: Vec::new(),
            invoices: Vec::new(),
        }
    }

    /// Cluster with five active members; no invoices.
    pub fn with_members() -> Self {
        let mut f = Self::bare();
        f.init_cluster().assert_success();
        for (i, code) in MEMBER_CODES.iter().enumerate() {
            let vat = format!("BE0{:09}", 100_000_001 + i as u64 * 111_111);
            let m = TestMember {
                code,
                name: format!("Fictional {code} BV"),
                vat_hash: sha256(&[vat.as_bytes()]),
                vat,
                admin: Keypair::new(),
                ops: Keypair::new(),
                address: Pubkey::default(),
            };
            let address = member_pda(&f.cluster, &m.vat_hash);
            f.members.push(TestMember { address, ..m });
            f.add_member(i).assert_success();
        }
        f
    }

    /// Cluster, five members and the ten demo invoices, all accepted.
    pub fn with_accepted_invoices() -> Self {
        let mut f = Self::with_members();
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
        let ix = self.init_cluster_ix(self.mint, token::ID, ELIGIBILITY_DELAY, MIN_WINDOW);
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
            self.invoices.push(DemoInvoice {
                id,
                number,
                debtor: index(inv["debtor"].as_str().unwrap()),
                seller,
                amount: inv["amount_eur"].as_u64().unwrap() * EUR,
                days_overdue: inv["days_overdue"].as_i64().unwrap(),
                address,
            });
        }
    }

    /// Due date at 00:00 UTC, `days_overdue` days before T0.
    pub fn due_ts(&self, i: usize) -> i64 {
        T0 - self.invoices[i].days_overdue * DAY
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
        ata(&self.round(id), &self.mint)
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
                token_program: token::ID,
                vault: ata(&round, &self.mint),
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
                vault: ata(&round, &self.mint),
                source,
                mint: self.mint,
                token_program: token::ID,
                system_program: system_program::ID,
            },
            unknot::instruction::DepositBudget { amount },
        )
    }

    pub fn deposit(&mut self, round_id: u64, member: usize, amount: u64) -> TxResult {
        let source = (amount > 0).then(|| ata(&self.members[member].ops.pubkey(), &self.mint));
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
            &token::ID,
        );
        self.send(&[create], &[]).assert_success();
        let account = ata(&owner, &self.mint);
        if amount > 0 {
            MintTo::new(
                &mut self.svm,
                &self.mint_authority,
                &self.mint,
                &account,
                amount,
            )
            .send()
            .unwrap();
        }
        account
    }

    /// A token account (owned by the token program, but not a mint).
    pub fn fund_ops_raw(&mut self) -> Pubkey {
        let owner = Keypair::new();
        let create = associated_token::spl_associated_token_account::instruction::create_associated_token_account_idempotent(
            &self.payer.pubkey(),
            &owner.pubkey(),
            &self.mint,
            &token::ID,
        );
        self.send(&[create], &[]).assert_success();
        ata(&owner.pubkey(), &self.mint)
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

/// Asserts that the transaction failed with the given program error (by code and by name).
pub fn assert_unknot_error(result: &TxResult, e: UnknotError) {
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
}

/// Asserts the System Program's "account already in use" error (custom error 0),
/// which the UI shows as DuplicateInvoice.
pub fn assert_already_in_use(result: &TxResult) {
    let err = result.error().unwrap_or_default();
    assert!(
        err.contains("Custom(0)") && result.logs().iter().any(|l| l.contains("already in use")),
        "expected System Program 'already in use', got {err:?}\nlogs:\n{}",
        result.logs().join("\n")
    );
}
