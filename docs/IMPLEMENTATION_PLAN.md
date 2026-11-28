# Unknot — Uygulama Planı (Anchor 1.2.2)

27 Kasım 2026 (cuma) · Kaynak: `docs/SPEC.md`, `docs/DESIGN.md`, `reference-models/`, hazır `packages/solver`. SPEC'i değiştirmez; gereken değişiklikler §7'de öneri olarak durur. §7'deki P1, P2, P5 ve P7 kararları 27 Kasım'da verildi; diğerleri karar bekliyor.

**Bugün cuma; SPEC'in kapısı bu akşam 22:00:** çekirdek üç test (1, 3, 5) geçiyor ve devnet'te Tur 1 €33,000 kapatıyor.

## 0. Kararların özeti

| Konu | Karar |
| --- | --- |
| Anchor | 1.2.2 (`anchor-lang`, `anchor-spl` `=1.2.2`, `init-if-needed` özelliği), Solana CLI 4.1.2, platform-tools v1.57, `rust-toolchain.toml` = 1.89.0 (Anchor 1.2.2 şablonunun MSRV'si) |
| Program testleri | Rust, programın kendi crate'inde `programs/unknot/tests/`; **doğrudan LiteSVM 0.15** (+ `litesvm-token`), Anchor 1.2.2'nin kendi test şablonuyla aynı sürüm ve aynı kilit dosyası tabanı. anchor-litesvm 0.4.0 derleniyordu ama altındaki LiteSVM 0.11, platform-tools v1.57'nin varsayılan çıktısı olan SBPF v3 programlarını yükleyemiyor (`InvalidAccountData`); 27 Kasım'da §4.3'teki yedeğe geçildi. `.cargo/config.toml` MSRV'ye duyarlı çözümleyiciyi açar (Agave 4.4 crate'leri Rust 1.98 istiyor; kilit dosyası 4.1.2'de) |
| İstemci | Codama (`@codama/nodes-from-anchor` IDL spec 0.1.0 → `@codama/renderers-js`) + `@solana/kit`; `packages/client/src/generated/` elle düzenlenmez |
| settle_round boyutu | 821 bayt (2 imzacı, 6 fatura, 5 MemberRound, ComputeBudget ile). En kötü durum 12 MemberRound: 1.052 bayt < 1.232. İkisi de 27 Kasım'da testte derlenen v0 işlemden ölçüldü (§2). Adres tablosu (ALT) gerekmez |
| CU | settle_round ölçüldü (27 Kasım, LiteSVM 0.15): demo turu yaklaşık 20.080 CU, en kötü durum (12 MemberRound) 27.476 CU; işlem toplamı yaklaşık 20.380 / 27.776 (§2). ComputeBudget zorunlu değil; ölçülen işlem CU'su × 1,3 ile `SetComputeUnitLimit` ve küçük öncelik ücreti verilir |
| Relayer (a) | Next.js API route'u; Kora'nın `create_account_only_via` + `max_allowed_lamports` politikasının eşdeğeri (§6a) |
| Anahtarlar (b) | Üye anahtarları tarayıcıda (çıkarılabilir 32 bayt tohum); operatör, çözücü, relayer ve tEURC mint yetkisi sunucuda, ayrı ayrı anahtarlar (§6b) |
| Doğrulama (c) | Girdi zincirden geriye doğru kurulur; gün = `floor((cutoff_ts − due_ts) / 86400)`; sunucu ve doğrulama sayfası aynı `buildSolverInput` fonksiyonunu çalıştırır (§6c) |
| Pencereler (d) | Uygunluk 15 sn, fon 30 sn, kapanış (settle) 600 sn, `min_window_s` 15 (§6d) |
| Sıralama | Kesin artan, ham 32 bayt (`Pubkey: Ord`); çözücünün `compareAddresses` fonksiyonu da aynı sırayı kullanıyor |

## 1. Program: hesap yapıları

### 1.1 Anchor 1.2.2'ye özgü noktalar (2.0 değil)

- `Context<'info, T>` tek ömürlü (`lang/src/context.rs:9`); `remaining_accounts: &'info [AccountInfo<'info>]` doğrudan `Account::<T>::try_from` fonksiyonuna verilebilir (`lang/src/accounts/account.rs:330`). Handler imzası: `fn settle_round<'info>(ctx: Context<'info, SettleRound<'info>>, legs: Vec<Leg>)`.
- `CpiContext::new(program_id: Pubkey, accounts)`: ilk argüman artık `AccountInfo` değil, program **kimliği** (`context.rs:188`).
- Aynı yazılabilir hesabın iki kez geçilmesi varsayılan olarak yasak (1.0 değişikliği). Kural: `payer` dışındaki imzacılar `mut` olmaz. Testlerde payer ile başka bir yazılabilir hesap aynı anahtar olmaz.
- `init` artık hesap önceden lamport tutuyorsa `CreateAccountAllowPrefund` kullanıyor (1.2.2; `lang/syn/src/codegen/accounts/constraints.rs:1835-1880`). SIMD-0312 devnet'te 1052. epoktan beri etkin (kontrol edildi). Bu sayede PDA adresine önceden lamport gönderip init'i kilitleme saldırısı işe yaramaz.
- `init_if_needed` + `associated_token::*` SPEC'in "idempotent oluştur + doğrula" davranışını üretiyor (`constraints.rs:776-815`), **ama** Anchor tüm `init`/`init_if_needed` alanlarını diğer kısıtlardan önce çalıştırıyor (`lang/syn/src/codegen/accounts/try_accounts.rs:274-310`). Kasa böyle açılsaydı sahte token programında hata SPEC adıyla değil ATA programından gelirdi. Bu yüzden kasa, kısıtlar geçtikten sonra handler'da `create_idempotent` ile açılır ve sahibi, mint'i ve token programı elle doğrulanır (BadVault). MemberRound için `init_if_needed` kullanılır (`anchor-lang` `init-if-needed` özelliği açık).
- IDL zincire Program Metadata ile yüklenir (`anchor idl init`, 1.0'dan beri program kimliği argümanı almaz).
- TS paketi `@anchor-lang/core` olarak yeniden adlandırıldı. Biz onu değil Codama + kit kullanıyoruz.

### 1.2 Hesap boyutları (8 bayt discriminator dahil)

| Hesap | Boyut | Kira (≈ SOL) |
| --- | --- | --- |
| Cluster | 137 | 0,00184 |
| Member | 218 (§7-P1: `name` 32 + `vat` 16 bayt dahil) | 0,00241 |
| Invoice | 202 | 0,00230 |
| Round | 122 | 0,00174 |
| MemberRound | 98 | 0,00157 |
| Kasa / çekim ATA'sı | 165 (Token-2022: 170) | 0,00204 |

Kum havuzunda bir tam koşu (küme, 5 üye, 10 fatura, 2 tur, 10 MemberRound, ATA'lar, yaklaşık 60 işlem ücreti) yaklaşık **0,075 SOL** tutar. 1 SOL ile yaklaşık 13 jüri koşusu yapılabilir; relayer'da en az 3–5 SOL bulunmalı.

### 1.3 Talimatlar

Gösterim: **A** = Anchor kısıtı (hata `@ UnknotError::X` ile SPEC adına bağlanır), **H** = handler içinde kontrol. `payer` her yerde `Signer + mut`'tur ve yalnızca `init`, `init_if_needed` ve ATA oluşturma CPI'sinin fon hesabıdır; hiçbir `transfer_checked`'in kaynağı ya da yetkilisi olmaz.

| # | Talimat (argümanlar) | Adlandırılmış hesaplar ve Anchor kısıtları | Handler (H) | remaining_accounts |
| --- | --- | --- | --- | --- |
| 1 | `init_cluster(cluster_id: u64, eligibility_delay_s: i64, min_window_s: i64)` | `operator: Signer`; `payer`; `cluster: Account<Cluster>` init, seeds `["cluster", operator, cluster_id_le]`; `mint: UncheckedAccount` (handler'da: sahibi token programı, 82 bayt ve başlatılmış); `token_program: UncheckedAccount`; `system_program` | token_program ∈ {Token, Token-2022} → InvalidTokenProgram; `mint.owner == token_program` → InvalidTokenProgram; Token-2022 ise `mint.data_len() == 82` (uzantısız) → UnsupportedMint; `eligibility_delay_s ≥ 15`, `min_window_s > 0` → WindowTooShort | — |
| 2 | `add_member(vat_hash: [u8;32], name: [u8;32], vat: [u8;16], ops_key: Pubkey, payout_owner: Pubkey)` | `operator: Signer`; `admin: Signer`; `payer`; `cluster` has_one operator → Unauthorized; `member` init, seeds `["member", cluster, vat_hash]` | status = Active. `name` ve `vat` (normalize edilmiş KDV no, sağdan sıfırla doldurulmuş) operatörün imzaladığı talimatla yazılır (§7-P1); `sha256(vat'ın dolgusuz hali) == vat_hash` kontrolü → InvalidAccount. Aynı vat_hash → System `AccountAlreadyInUse`; MemberAdded olayı | — |
| 3 | `create_invoice(inv_key: [u8;32], amount: u64, due_ts: i64, ubl_hash: [u8;32])` | `seller_ops: Signer`; `cluster`; `seller: Account<Member>` (A: `seller.cluster == cluster` → WrongCluster, Active → MemberNotActive, `ops_key == seller_ops` → Unauthorized); `debtor: Account<Member>` (aynı küme ve Active kontrolleri; `debtor != seller` → SelfInvoice); `invoice` init, seeds `["inv", cluster, seller, inv_key]`; `payer`; `system_program` | `amount > 0` ve `amount % 10_000 == 0` → NotCentMultiple (§7-P5: sıfır da bu hatayı verir); outstanding = amount; InvoiceCreated olayı | — |
| 4 | `accept_invoice()` | `debtor_ops: Signer`; `debtor: Account<Member>` (`ops_key == debtor_ops` → NotDebtor); `invoice` mut (`invoice.debtor == debtor` → NotDebtor, status Created → InvalidInvoiceStatus) | Accepted, `accepted_at = now`; InvoiceAccepted olayı | — |
| 5 | `open_round(solver: Pubkey, funding_window_s: i64, settle_window_s: i64)` | `operator: Signer`; `cluster` mut, has_one operator → Unauthorized, `active_round == 0` → RoundAlreadyActive; `round` init, seeds `["round", cluster, (cluster.round_counter+1)_le]`; `mint` (`address = cluster.mint` → UnsupportedMint); `vault` (`address = ATA(round, cluster.mint, cluster.token_program)` → BadVault; handler'da `create_idempotent`, ardından sahip/mint/token programı doğrulaması → BadVault); `token_program` (`address = cluster.token_program` → InvalidTokenProgram); `associated_token_program`; `system_program`; `payer` | Her iki pencere ≥ min_window_s → WindowTooShort; `round_counter += 1`; cutoff_ts = now; funding_deadline = now + fon penceresi; settle_deadline = funding_deadline + kapanış penceresi; `active_round = id` | — |
| 6 | `deposit_budget(amount: u64)` | `ops: Signer`; `member` (`ops_key == ops` → Unauthorized, Active → MemberNotActive, `member.cluster == round.cluster` → WrongCluster); `cluster` (`address = round.cluster`); `round` mut (Funding → WrongPhase); `member_round` init_if_needed, seeds `["mr", round, member]`; `vault: InterfaceAccount<TokenAccount>` mut (`address = ATA(round, cluster.mint, cluster.token_program)` → BadVault); `source: Option<InterfaceAccount<TokenAccount>>` mut; `mint`; `token_program` (adres kontrolü); `payer`; `system_program` | `now < funding_deadline` → DeadlinePassed. MemberRound yeni açılıyorsa round, member ve bump yazılır. amount > 0 ise `source` zorunlu (yoksa InvalidAccount), `transfer_checked`, ardından `vault.reload()` ve artış kadar bütçe; `round.total_budget += artış`; BudgetDeposited olayı | — |
| 7 | `settle_round(legs: Vec<Leg>)`, `Leg { debtor_mr: u8, seller_mr: u8, x: u64 }` | `solver: Signer` (`address = round.solver` → NotSolver); `cluster` mut (`address = round.cluster` → WrongCluster); `round` mut. `active_round == round.id` → WrongRound kısıt değil, handler'da §1.4 adım 1'in sonunda: kapanmış turda ikinci settle WrongPhase alır | §1.4'teki sırayla | **Önce MemberRound'lar, sonra faturalar**: `n_inv = legs.len()`, `n_mr = remaining.len() − n_inv` |
| 8 | `claim()` | **`destination` ilk alan**: `UncheckedAccount` mut, `address = ATA(member.payout_owner, cluster.mint, cluster.token_program)` → WrongPayoutAccount; `member`; `payout_owner` (`address = member.payout_owner`); `cluster` (`address = round.cluster`); `round` (Settled ya da Aborted → WrongPhase); `member_round` mut, seeds + bump (`claimed == false` → AlreadyClaimed); `vault` mut (→ BadVault); `mint`; `token_program`; `associated_token_program`; `system_program`; `payer` | Tutar = budget + net (Settled; i128 → u64 checked → MathOverflow) ya da budget (Aborted). Tutar 0 ise yalnızca claimed = true. Değilse `create_idempotent` (payer = relayer) ve round PDA imzasıyla `transfer_checked`; Claimed olayı | — |
| 9 | `abort_round()` | `caller: Signer`; `cluster` mut (`address = round.cluster`); `round` mut (Funding → WrongPhase) | `caller != cluster.operator` ise `now ≥ settle_deadline` şartı → DeadlineNotReached; Aborted; `active_round = 0`; RoundAborted olayı | — |
| 10 | `veto_invoice()` | `debtor_admin: Signer`; `debtor` (`admin == debtor_admin` → Unauthorized); `invoice` mut (`debtor == debtor.key` → NotDebtor; Accepted → InvalidInvoiceStatus); `cluster` (`address = invoice.cluster`) | `now < accepted_at + delay` → DeadlinePassed; Vetoed; InvoiceVetoed olayı (§7-P2) | — |
| 11 | `reduce_invoice(amount)` (Should) | `seller_ops: Signer`; `seller` (ops kontrolü); `invoice` mut (`invoice.seller == seller` → Unauthorized); `cluster` (`address = invoice.cluster`; `active_round == 0` → RoundAlreadyActive) | 0 < amount ≤ outstanding → ExceedsOutstanding; kuruş katı → NotCentMultiple; **InvoiceReduced olayı** (§7-P2, doğrulama için gerekli) | — |
| 12 | `set_ops_key(new: Pubkey)` (Should) | `admin: Signer`; `member` mut (`admin` → Unauthorized; Active → MemberNotActive) | ops_key değişir | — |
| 13 | `set_dispute(disputed: bool)` (Could; dispute ve undispute tek talimat) | `debtor_ops: Signer`; `debtor`; `invoice` mut; `cluster` (`active_round == 0` → RoundAlreadyActive) | Accepted ↔ Disputed, aksi InvalidInvoiceStatus; olay (§7-P2) | — |
| 14 | `set_member_status(status)` (Could) | `operator: Signer`; `cluster` has_one operator; `member` mut (`member.cluster == cluster` → WrongCluster) | Active ↔ Suspended | — |

Not: `token_program` her yerde `UncheckedAccount` + `address = cluster.token_program @ InvalidTokenProgram` olarak tanımlanır. `Interface<TokenInterface>` kullanılsaydı sahte program Anchor'ın kendi `InvalidProgramId` hatasıyla düşerdi ve arayüz SPEC'teki adı gösteremezdi. Kasa adresi de `associated_token` yerine `address = ATA(...) @ BadVault` ile kontrol edilir (yalnızca `open_round` oluşturur).

### 1.4 settle_round kontrol sırası

Hangi hatanın döneceğini bu sıra belirler; testler buna göre yazılır. Video saldırıları için de önemli: zaman kontrolleri en başta olduğu için arayüz, saldırı düğmelerini **fon süresi dolana kadar kapalı** tutmalı, yoksa ekranda BudgetDeficit yerine DeadlineNotReached çıkar.

1. Faz ve zaman: `round.state == Funding` → WrongPhase; `now ≥ funding_deadline` → DeadlineNotReached; `now < settle_deadline` → DeadlinePassed; `cluster.active_round == round.id` → WrongRound.
2. Sayılar: `legs.len() ≤ 6` → TooManyInvoices; `remaining.len() ≥ legs.len()` → InvalidAccount; `n_mr ≤ 12` → InvalidAccount.
3. Her MemberRound: sahibi program, discriminator ve yazılabilirlik → InvalidAccount (Anchor'ın kendi hatası yerine; ardından `try_from`); bir öncekinden kesin büyük adres → AccountsNotSorted; `mr.round == round` → WrongRound.
4. Her fatura (bacak i): sahibi, discriminator ve yazılabilirlik → InvalidAccount; kesin artan sıra → AccountsNotSorted; `inv.cluster == round.cluster` → WrongCluster; Accepted → InvalidInvoiceStatus; `accepted_at + delay ≤ cutoff` → NotYetEligible; `due_ts ≤ cutoff` → NotDue; `x > 0` ve `x % 10_000 == 0` → NotCentMultiple; `x ≤ outstanding` → ExceedsOutstanding; indeksler `< n_mr` ve `mrs[d].member == inv.debtor`, `mrs[s].member == inv.seller` → MemberMismatch.
5. Bellekte i128 Δ (checked → MathOverflow); her MemberRound için `net + Δ ≥ −budget` → BudgetDeficit; ΣΔ == 0 → NonZeroNetSum.
6. Yazma: her fatura için `outstanding −= x`; her MemberRound bir kez `net += Δ` (`exit`); Round Settled, `total_x`; `active_round = 0`; `emit!(RoundSettled { round, legs: [(invoice, x, prev_outstanding)], total_x })`.

Döngüde `find_program_address` çağrılmaz (her deneme yaklaşık 1,5 bin CU). Sahip, discriminator ve geri bağlantılar yeterli, çünkü bu discriminator'a sahip bir hesabı yalnızca program, kendi PDA'sında oluşturabilir.

### 1.5 SPEC'te adı olmayan durumların eşlemesi

| Durum | Hata |
| --- | --- |
| Bacak sayısı hesaplarla uyuşmuyor, MemberRound sayısı 12'yi aşıyor, amount > 0 iken `source` yok | InvalidAccount |
| Bacağın MemberRound indeksi aralık dışında | MemberMismatch |
| amount ya da x sıfır | NotCentMultiple (§7-P5: yeni hata eklenmez) |
| Yanlış mint | UnsupportedMint |
| Süresi dolmuş veto | DeadlinePassed |
| Operatör olmayanın erken iptali | DeadlineNotReached |
| Aynı numarayla ikinci fatura ya da ikinci KDV kaydı | System Program hatası 0 (`AccountAlreadyInUse`); arayüz bunu `create_invoice` içinde DuplicateInvoice olarak gösterir |

### 1.6 Referans dosyalar (`~/unknot-refs`, anchor klonu `v1.2.2`)

| Konu | Dosya |
| --- | --- |
| token_interface + transfer_checked | `anchor/tests/escrow/programs/escrow/src/lib.rs:21,84-95,119-157`; `program-examples/tokens/escrow/anchor/programs/escrow/src/instructions/shared.rs` (Anchor 1.2.1 ile yardımcı) |
| PDA imzalı transfer | `anchor/tests/escrow/programs/escrow/src/lib.rs:80-88` (`with_signer`); `program-examples/tokens/escrow/anchor/programs/escrow/src/instructions/take_offer.rs:89-125` (`new_with_signer`) |
| Idempotent ATA | `anchor/spl/src/associated_token.rs:36` (`create_idempotent`, claim için); init_if_needed kullanımı: `anchor/tests/misc/programs/misc/src/context.rs:426-448`; üretilen kod: `anchor/lang/syn/src/codegen/accounts/constraints.rs:776-815`; `associated_token::token_program` örneği: `program-examples/tokens/escrow/anchor/programs/escrow/src/instructions/take_offer.rs:32` |
| emit! olayları | `anchor/tests/events/programs/events/src/lib.rs:12,20,46,52` (`emit_cpi` alternatifi: `:27,42`) |
| remaining_accounts okuma ve yazma | `anchor/tests/misc/programs/remaining-accounts/src/lib.rs:25-38` (`Account::try_from`, `is_writable`, `exit`); `program-examples/tokens/token-2022/transfer-fee/anchor/programs/transfer-fee/src/instructions/harvest.rs:19` |
| Context ve CpiContext imzaları | `anchor/lang/src/context.rs:9,188,198` |
| LiteSVM test iskeleti | `anchor/cli/src/template.rs:1994-2060` (Anchor 1.2.2'nin kendi şablonu); `program-examples/tokens/escrow/anchor/programs/escrow/tests/test_escrow.rs`; `anchor-litesvm/README.md:60-90`; saat ayarı: `litesvm/crates/litesvm/src/lib.rs:992` (`set_sysvar::<Clock>`) |
| Kora politikası (relayer için referans) | `kora/kora.toml:62-100,205-208`; `kora/crates/lib/src/plugin/plugin_create_account_only_via.rs` |

## 2. settle_round: işlem boyutu ve CU

Varsayımlar: v0 işlem, ALT yok, relayer ücret ödeyici + çözücü imzacı, 6 fatura, 5 MemberRound, iki ComputeBudget talimatı.

| Parça | Hesap | Bayt |
| --- | --- | --- |
| İmzalar | 1 (uzunluk) + 2 × 64 | 129 |
| Mesaj öneki ve başlık | 1 (v0) + 3 | 4 |
| Statik anahtarlar | 1 + 17 × 32 (relayer, çözücü, cluster, round, 5 MR, 6 fatura, program, ComputeBudget) | 545 |
| Son blok özeti | | 32 |
| Talimat sayısı | | 1 |
| settle_round | 1 (program indeksi) + 1 + 14 hesap indeksi + 1 + veri 72 (8 discriminator + 4 vec uzunluğu + 6 × 10) | 89 |
| SetComputeUnitLimit / SetComputeUnitPrice | (1+1+0+1+5) + (1+1+0+1+9) | 20 |
| ALT sayısı | | 1 |
| **Toplam** | | **821 / 1.232 (411 bayt pay)** |

- Tek imzacı (çözücü aynı zamanda ücret ödeyici): 725 bayt.
- En kötü durum 12 MemberRound (6 faturada 12 farklı üye): +7 anahtar ve +7 indeks = 1.052 bayt. Yine sığıyor. SPEC'teki "5 üye hesabı" yalnızca demo değeri; program sınırı 12.
- deposit_budget için tek işlemde en fazla 2 üye (5 üye 1.232 baytı aşıyor); arayüz her üye için ayrı işlemi paralel gönderir.

**Ölçüm (27 Kasım, LiteSVM 0.15, `anchor build` çıktısı).** Testler settle_round'u sunucunun göndereceği biçimde yollar (`tests/common` → `settle_as_server`): v0, ALT yok, relayer ücreti öder, çözücü imzalar, önce SetComputeUnitLimit ve SetComputeUnitPrice gelir. Bayt, derlenen v0 işlemin tel biçiminden sayılır (`wire_size`); CU, programın "consumed" günlük satırından ve işlemin `compute_units_consumed` değerinden okunur. Önce simülasyonla ölçülür, sonra ölçülen işlem CU'su × 1,3 sınırla gönderilir. `cargo test -p unknot -- --nocapture` hepsini yazdırır.

| Durum | Bayt | Program CU | İşlem CU (2 ComputeBudget dahil) | Gönderilen sınır (işlem × 1,3) |
| --- | --- | --- | --- | --- |
| Demo Tur 1 (6 fatura, 5 MemberRound) | 821 | 20.080 | 20.380 | 26.494 |
| Demo Tur 2 (6 fatura, 5 MemberRound) | 821 | 20.076 | 20.376 | 26.489 |
| En kötü durum (6 fatura, 12 MemberRound; `test_cu_settle_round`) | 1.052 | 27.476 | 27.776 | 36.109 |

Test anahtarları her çalıştırmada rastgele üretildiği ve adres karşılaştırması ilk farklı baytta durduğu için CU birkaç birim oynar (Tur 1 iki çalıştırmada 20.080 ve 20.078). Bayt tahmini birebir tuttu. CU, aşağıdaki ilk tahminin yarısının altında; testin 100 binlik sınırının ve 200 binlik varsayılanın çok altında. Sunucu testteki gibi önce simüle edip × 1,3 verir; simülasyonsuz sabit bir değer gerekirse en büyük durumun × 1,3'ü, 36.200 kullanılır. Öncelik ücreti testte 10.000 mikro-lamport/CU (26.494 sınırla yaklaşık 265 lamport).

**İlk CU tahmini (ölçümden önce):** dağıtım ve argüman çözme yaklaşık 2 bin; Cluster ve Round yaklaşık 4 bin; 11 kalan hesabın kontrolü ve çözülmesi 15–20 bin; mantık 3 binin altında; 11 + 2 hesabın yazılması yaklaşık 15–18 bin; `emit!` (yaklaşık 340 bayt olay) 2–5 bin. Toplam 40–55 bin, en kötü durumda yaklaşık 70 bin. claim (ATA adresi türetme + `create_idempotent` + transfer) tahmini 40–60 bin; claim yazılınca aynı yolla ölçülür.

## 3. SPEC'teki çelişki, eksik ve zor noktalar

| # | Bölüm | Sorun | Önerilen çözüm |
| --- | --- | --- | --- |
| S1 | Talimatlar #7 | remaining_accounts'un MemberRound/fatura sınırı ve talimat verisinin biçimi tanımlı değil | Çözücünün `toSettleArgs` çıktısı esas alınır: `legs: Vec<{debtor_mr: u8, seller_mr: u8, x: u64}>`, `n_mr = remaining − legs` (§7-P3) |
| S2 | Talimatlar #7 | Yazılabilirlik kontrolü yalnızca MemberRound için yazılmış; faturalar da yazılıyor | Faturalar için de yazılabilirlik kontrolü → InvalidAccount |
| S3 | Hata kodları | Anchor'ın kendi hataları (sahip, discriminator, `Interface` tipi, `associated_token` kısıtları) SPEC adlarını gizler | Elle sahip/discriminator kontrolü; `UncheckedAccount` + `address = … @ Hata`; eşleme tablosu §1.5 |
| S4 | Olaylar | InvoiceReduced, InvoiceVetoed ve dispute olayları yok; doğrulama sayfası geriye doğru kurulumda bunlara muhtaç | Olaylar eklenir (§7-P2, kabul edildi) |
| S5 | Hesap yapıları / İstemci | "Satıcının doğrulanmış adı zincirden okunur" diyor ama Member'da ad alanı yok; DESIGN kartlarda KDV numarasını gösteriyor, zincirde yalnızca özeti var | Member'a operatörün yazdığı `name` (32 bayt) ve gösterim için `vat` (16 bayt, düz metin) eklenir (§7-P1, kabul edildi). KDV numarası zaten herkese açık bir tanımlayıcı |
| S6 | Kapsam | (Çelişki değil, 27 Kasım'da netleşti.) Could olan: kapanan her fatura için indirilebilir "ödendi" (durum kodu PD) Invoice Response XML'i. Slayttaki "Peppol Invoice Response": borçlu kabulünü bir Peppol erişim noktası üzerinden alma fikri (yol haritası) | İkisi ayrı kalır; değişiklik yok |
| S7 | Teknik notlar / Demo | Gerçek devnet EURC ile kayıtlı tur demo tutarlarıyla (toplam €16,600 bütçe) mümkün değil: Circle musluğu günde küçük miktar veriyor | EURC turu aynı faturaların 1/1000 ölçekli kopyasıyla yapılır (€48, €31…; bütçeler €8.50, €1.20, €0.45, €6.45). Ağ akışı ölçeklenince çözüm de ölçeklenir ve tüm değerler kuruş katı kalır (§7-P7, kabul edildi). Musluk sınırı bugün doğrulanır |
| S8 | Çözücü / Doğrulama | "Vadeden bu yana gün" ve due_ts'nin UBL'den nasıl çıktığı tanımlı değil | `due_ts` = UBL `cbc:DueDate` 00:00:00 UTC; gün = `floor((cutoff_ts − due_ts)/86400)`. Tüm due_ts gece yarısında olduğu için turlar arası gün kayması tüm faturalarda eşit olur ve en iyi çözüm değişmez (§6c) |
| S9 | Hesap yapıları (inv_key) | "‖ yıl" hangi tarihin yılı, belli değil; Credit Note'ta atıf yapılan faturanın yılı UBL'de isteğe bağlı | Yıl = `cbc:IssueDate` yılı. Credit Note için `BillingReference/InvoiceDocumentReference/IssueDate` zorunlu tutulur; yoksa ayrıştırıcı reddeder |
| S10 | Talimatlar #3 | amount 0 için hata adı yok (`0 % 10000 == 0`) | NotCentMultiple kullanılır, yeni hata yok (§7-P5, karar verildi) |
| S11 | Talimatlar #6 | "tutar ≥ 0" u64'te anlamsız; amount 0 iken hangi hesapların gerektiği belirsiz | Yalnızca `source` isteğe bağlı (Anchor `Option<…>`); kasa, mint ve token programı her zaman verilir (kasa open_round'da açıldı). Nakitsiz turda tarayıcı anahtarlarının token hesabı gerekmez |
| S12 | Talimatlar #9 | "Herkes ya da operatör" Anchor'da tek imzacıyla ifade edilir | `caller: Signer`; handler: operatör değilse `now ≥ settle_deadline` |
| S13 | İşlem biçimi | "5 üye hesabı" sabit gibi yazılmış | Program sınırı 12; boyut §2'de |
| S14 | Kum havuzu | Kapanış penceresi tanımsız | §6d |
| S15 | Arayüz / Doğrulama | RoundSettled yalnızca dokunulan faturaları içeriyor | Geriye doğru kurulum §6c; olaydaki "önceki kalan" ile çapraz kontrol |
| S16 | Demo akışı | Video kancasındaki €260 / €20 grafiği zincirden gelmiyor, oysa DESIGN "sabit demo rakamı yok" diyor | Kanca ürün ekranı değil, "illustration" etiketli bir slayt; kural ürün ekranları için geçerli |
| S17 | Arayüz (ip grafiği) | "Kapanan döngüler sırayla" isteniyor ama olayda döngü yok | İstemci tarafında akış ayrıştırma (x'leri ve kasa düğümü K'yi döngülere böl, adres sırasıyla deterministik); `packages/client` içinde küçük bir fonksiyon. SPEC değişikliği gerekmez |
| S18 | Repo kontrol listesi | `solana-verify` doğrulanabilir derlemesi Docker istiyor; bulut konteynerinde Docker yok | Doğrulanabilir derleme pazar günü GitHub Actions'ta (Docker var) ya da yerel WSL'de |
| S19 | (operasyon) | Program kimliği ve güncelleme yetkisi anahtarları bulut konteyneri silinince kaybolur, repoya da konamaz | Deploy bulut oturumundan yapılır. Program anahtarı, deploy cüzdanı anahtarı ve program yükseltme yetkisi anahtarı repoya girmez; bulut ortamının environment variables alanında `UNKNOT_PROGRAM_KEYPAIR`, `UNKNOT_DEPLOYER_KEYPAIR` ve `UNKNOT_UPGRADE_AUTHORITY_KEYPAIR` (JSON dizi) olarak saklanır. `scripts/cloud-setup.sh` bunlar tanımlıysa `target/deploy/unknot-keypair.json`, `~/.config/solana/id.json` ve `~/.config/solana/upgrade-authority.json` dosyalarına yazar (izin 600). Yükseltme yetkisi deploy cüzdanından ayrıdır; Vercel yalnızca `UNKNOT_DEPLOYER_KEYPAIR` alır ve programı yükseltemez. Yükseltme: `scripts/upgrade-program.sh` Sunucu anahtarları (relayer, çözücü, operatör, musluk) Vercel ortam değişkenlerinde (§6b) |

## 4. Monorepo ve test stratejisi

### 4.1 Yapı

```
unknot/
  Anchor.toml  Cargo.toml (workspace: programs/*)  Cargo.lock  rust-toolchain.toml (1.89.0)
  package.json  pnpm-workspace.yaml  tsconfig.base.json  .github/workflows/ci.yml
  programs/unknot/
    Cargo.toml            anchor-lang/anchor-spl =1.2.2; [profile.release] overflow-checks = true
    src/lib.rs            #[program], yalnızca yönlendirme
    src/state.rs          Cluster, Member, Invoice, Round, MemberRound, enum'lar
    src/errors.rs         SPEC listesiyle birebir aynı adlar
    src/events.rs         InvoiceCreated, InvoiceAccepted, BudgetDeposited, RoundSettled, Claimed, RoundAborted
                          + §7-P2: MemberAdded, InvoiceVetoed, InvoiceReduced, InvoiceDisputed
    src/constants.rs      CENT = 10_000, MAX_INVOICES = 6, MAX_MEMBER_ROUNDS = 12, MIN_ELIGIBILITY_DELAY = 15
    src/instructions/*.rs talimat başına bir dosya
    tests/common/mod.rs   fixture: küme, 5 üye, demo faturaları, saat ayarı, hata çıkarma
    tests/flow.rs         mutlu yol ve demo turları
    tests/attacks.rs      saldırı matrisi (§4.3)
  packages/solver/        HAZIR, dokunulmaz
  packages/ubl/           parse(), normalizeVat(), normalizeInvoiceNo(), invKey(), vatHash(), ublHash(); fixtures/demo/*.xml
  packages/client/        codama.ts, src/generated/ (elle düzenlenmez), src/{pdas.ts, round-input.ts, events.ts, errors.ts, cycles.ts}
  app/                    Next.js (App Router) + Tailwind v4; app/api/{relay, rpc, operator/add-member, operator/open-round, solver/settle, sandbox/{config,cluster,fund}, attack}; sayfalar: /, /round, /round/next, /audit?round=<tur adresi>
  scripts/                setup-mint.ts, bootstrap-devnet.ts, eurc-round.ts, gen-ubl-fixtures.ts, cloud-setup.sh
  reference-models/  docs/
```

Komutlar (CLAUDE.md ile aynı): `anchor build && cargo test -p unknot`, `pnpm -r test`, `pnpm codama`.

### 4.2 Test kuralları

- Testler programın kendi tiplerini kullanır (`unknot::accounts::X`, `unknot::instruction::X` + `ToAccountMetas`/`InstructionData`; Anchor 1.2.2 şablonu gibi). `declare_program!` gerekmez. `.so` dosyası `anchor build` ile üretilir, `include_bytes!` ile yüklenir.
- LiteSVM saati önce gerçekçi bir zamana ayarlanır (`set_sysvar::<Clock>`). Pencereler saat ileri alınarak sınanır.
- Her red testi **hata adını** doğrular (Anchor özel hata kodu → enum) ve işlemden önceki ile sonraki hesap verisinin bayt bayt aynı kaldığını kontrol eder ("reddedilen işlem hiçbir şeyi değiştirmez").
- Demo turu testleri `reference-models/demo_expected.json` dosyasını okur ve faturaları (debtor, creditor, amount) ile eşler. Settle bacakları `@unknot/solver` çıktısından değil, JSON'daki x'lerden kurulur; çözücü ile program böylece bağımsız kalır.
- Bütün testler bittikten sonra 7 değişmez tek bir yardımcıyla kontrol edilir: token korunumu, kasa ≥ 0, `net ≥ −budget`, `Σnet = 0`, ödenen = sönen, kalan ≥ 0, tek çekim.

### 4.3 Saldırı matrisi → test adı → beklenen sonuç

| # | Test | Beklenen |
| --- | --- | --- |
| 1 | `test_claim_redirect_rejected` | WrongPayoutAccount |
| 2 | `test_double_claim_rejected` | AlreadyClaimed |
| 3 | `test_overbudget_settle_rejected` | BudgetDeficit |
| 4 | `test_duplicate_invoice_rejected` | AccountsNotSorted |
| 4 | `test_duplicate_member_rejected` | AccountsNotSorted |
| 5 | `test_old_member_round_rejected` | WrongRound |
| 6 | `test_cross_cluster_invoice_rejected` | WrongCluster |
| 7 | `test_abort_settled_rejected` | WrongPhase |
| 8 | `test_exceeds_outstanding_rejected` | ExceedsOutstanding |
| 9 | `test_precreated_vault_ok` | Başarılı (kasa ATA'si önceden açılmış) |
| 10 | `test_not_yet_eligible` | NotYetEligible (+ veto penceresi içinde `veto_invoice` başarılı, sonra DeadlinePassed) |
| 11 | `test_not_due` | NotDue |
| 12 | `test_duplicate_invoice_number` | System hatası 0 (AccountAlreadyInUse) |
| 13 | `test_invoice_squat_rejected` | Unauthorized (saldırgan, kurbanın Member adresiyle imzalıyor) |
| 14 | `test_self_invoice_rejected` | SelfInvoice |
| 15 | `test_nonsolver_settle_rejected` | NotSolver |
| 16 | `test_wrong_mint_rejected` | UnsupportedMint (deposit ve claim'de başka gerçek bir mint) |
| 16 | `test_fake_token_program_rejected` | InvalidTokenProgram |
| 17 | `test_sub_cent_rejected` | NotCentMultiple (create_invoice ve settle x) |
| 18 | `test_reduce_then_settle_fails_cleanly` | Tur sırasında reduce → RoundAlreadyActive. Turdan önce reduce yapılıp eski anlık görüntüyle settle → ExceedsOutstanding; durum değişmemiş. reduce (Should) yazılmazsa yalnızca ikinci yarı |

18 satır, 21 test fonksiyonu: 10. satıra ek olarak `test_stolen_ops_key_rotated` (çalınan işlem anahtarı `set_ops_key` ile değiştirilir). Should talimatları `reduce_invoice` (#11, InvoiceReduced olayıyla) ve `set_ops_key` (#12) 27 Kasım'da yazıldı; 18. satırın iki yarısı da sınanıyor. Sonuç tablosu `docs/attack-matrix.md`, `node scripts/attack-matrix.ts` ile `cargo test -p unknot -- --show-output` çıktısından üretilir (elle yazılmaz; `--check` güncelliği denetler).

**Ek testler (matris dışı):**
- `test_demo_round1_matches_reference`, `test_demo_round2_matches_reference` (çekimler S1 €3,100, L €13,500; kasaya giren 16,600 = çıkan).
- `test_sort_order_is_raw_bytes`: base58 metin sırası ile bayt sırasının farklı olduğu iki adres.
- `test_prefunded_pda_init_ok`: Round ve MemberRound adreslerine önceden lamport gönderilmiş. LiteSVM 0.11 SIMD-0312'yi desteklemiyorsa bu test doğrudan litesvm 0.15+ ile yazılır.
- `test_token2022_no_ext_ok`, `test_token2022_with_ext_rejected` (UnsupportedMint).
- `test_abort_after_deadline_by_anyone`, `test_abort_early_by_non_operator_rejected` (DeadlineNotReached).
- `test_zero_deposit_needs_no_token_account`.
- `test_cu_settle_round` (CU değerini yazdırır, 100 binin altında olduğunu doğrular).

**Önce yazılacaklar:** 1, 3 ve 5 numaralı testler ile iki demo turu testi. Kapı bunlara bağlı.

## 5. Çalışma düzeni: tek geliştirici, iki bulut oturumu

### 5.1 Dallar ve sahiplik

- **P0, iskelet (Oturum 1, ilk 30 dk, doğrudan main'e):** kök `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `Cargo.toml` workspace, `Anchor.toml`, `rust-toolchain.toml`, boş `programs/unknot` (Anchor'ın "hello" artıkları olmadan), CI iskeleti. Oturum 2 bu commit main'e girdikten sonra açılır. Böylece paylaşılan kök dosyalar iki dalda çakışmaz.
- Her oturum kendi `claude/…` dalında çalışır, main'den dallanır ve PR ile main'e girer. Main'e force-push yapılmaz. Birleştirmeden önce main'e rebase edilir. Merge commit kullanılır; geçmiş hackathon işini göstersin diye squash yok.
- **Oturum 1'in sahip olduğu yerler:** `programs/**`, `Anchor.toml`, `Cargo.*`, `scripts/` (zincir betikleri).
- **Oturum 2'nin sahip olduğu yerler:** `packages/ubl/**`, `scripts/gen-ubl-fixtures.ts`, `app/**`, ayrıca `packages/client/**` ve `app/api/**` (27 Kasım'da Oturum 1'den devralındı, çünkü Oturum 1 programla meşgul). Oturum 2 `programs/`'a dokunmaz; IDL değişince `pnpm codama` ile istemciyi yeniden üretir.
- Kök dosyalar ve `CLAUDE.md` yalnızca küçük, ayrı commit'lerle değişir; diğer oturum hemen rebase eder.
- IDL'i değiştiren her program PR'ı, `pnpm codama` ile yeniden üretilmiş istemciyi de içerir (Oturum 1 üretemiyorsa Oturum 2 main'e girdikten sonra tek komutla üretir).

### 5.2 Takvim

| Zaman | Oturum 1 (program) | Oturum 2 (UBL + tasarım temeli) |
| --- | --- | --- |
| Cuma öğleden önce | P0 iskelet → state, hatalar, olaylar → talimat 1–6 + mutlu yol testleri | `packages/ubl`: ayrıştırıcı (yalnızca PayableAmount; EUR değilse ret; DueDate, satıcı ve alıcı KDV numarası zorunlu; Credit Note), normalize, invKey, vatHash, ublHash. Testler: `~/unknot-refs/peppol-bis-invoice-3/rules/examples/*.xml` dosyaları ve hatalı örnekler |
| Cuma öğleden sonra | Talimat 7–10 → çekirdek üçlü (1, 3, 5) + demo turu testleri → CU ölçümü | 10 demo UBL dosyası `gen-ubl-fixtures.ts` ile `demo_expected.json`'dan üretilir: kurgusal Belçika firmaları, geçerli BE KDV (mod 97), vadeler gün tablosuna uygun, "fictional" notu. Peppol doğrulayıcısından geçirilir (çevrimiçi; ya da Java mevcut olduğu için yerelde Schematron) |
| Cuma akşamı | Devnet deploy (bulut oturumundan, S19) + `bootstrap-devnet.ts`: Tur 1 €33,000 | `app/` iskeleti: Tailwind v4 `@theme` token'ları, fontlar, kâğıt dokusu; Masthead, Stamp, InvoiceSlip, LedgerTable, AccountCard, RoundRail, düğmeler, boş/yükleniyor/hata durumları; yalnızca geliştirmede açık `/styleguide` sayfası; DESIGN §13 taraması |
| **22:00 kapısı** | Testler 1, 3, 5 geçiyor; devnet'te Tur 1 €33,000 kapanıyor | (Kapı geçilemezse Oturum 2 Should işlere başlamaz) |
| Cumartesi | Kalan 15 saldırı testi ve ek testler; Codama istemcisi; `round-input.ts`; relayer ve sandbox API'leri; IDL yükleme; EURC turu; (Should) reduce ve set_ops_key | Sabah ilk iş: likidite sürgüsü (çözücü tarayıcıda) ve ip grafiği. Ardından Cluster, Round, Fraud desk ve Audit ekranları `packages/client` ile bağlanır |
| **21:00 kapısı** | Devnet'te uçtan uca kesintisiz akış; video taslağı | |
| Pazar | Program dondurulur; doğrulanabilir derleme (GitHub Actions), etiket, README | Ekran görüntüleri (DESIGN §13), video |

## 6. Kesin kararlar

### (a) Relayer

Öneri kabul, şu netleştirmelerle. Kora (`~/unknot-refs/kora`) aynı kuralı `create_account_only_via` eklentisi ve `max_allowed_lamports` ile uyguluyor. Biz ayrı bir servis (Docker, ayrı barındırma) çalıştırmak yerine Next.js içinde `/api/relay` route'u yazıyoruz ve **aynı semantiği** uyguluyoruz. Gerekçe: üç günlük işte ek servis, ek bir dağıtım riski demek; kural kümesi zaten küçük.

1. **Girdi:** tarayıcının kısmen imzaladığı v0 işlem; ALT yok (yalnızca statik anahtarlar). Ücret ödeyici = relayer ve 0. indekste.
2. **En üst düzey programlar:** yalnızca `unknot`, `ComputeBudget` ve Associated Token programı. Ayrı bir fiyat sınırı yok: ücret (imza + öncelik ücreti) 0,01 SOL'luk işlem sınırına sayılır; CU sınırı ≤ 200 bin.
3. **Relayer'ın konumu:** relayer anahtarı yalnızca ücret ödeyici olarak, IDL'e göre bir unknot talimatının `payer` adlı hesap konumunda ve en üst düzey ATA `Create`/`CreateIdempotent` talimatının fon hesabı (0. konum) olarak görünebilir. Başka herhangi bir hesap konumunda (imzacı-yetkili ve remaining_accounts dahil) ya da herhangi bir Token/Token-2022 talimatında görünürse ret.
4. **Simülasyon** (`simulateTransaction`, `sigVerify: false`, `innerInstructions: true`, relayer hesabı izlenir):
   - Relayer'ın lamport kaybı ≤ işlem başına 0,01 SOL. En büyük meşru işlem: iki fatura oluşturmak ≈ 0,0046 SOL + ücret.
   - İç talimatlarda relayer yalnızca System `CreateAccount`/`CreateAccountAllowPrefund` (çağıran unknot ya da ATA programı) ve ATA `Create`/`CreateIdempotent` (çağıran unknot) içinde fon hesabı olabilir.
   - Hiçbir Token/Token-2022 talimatında relayer bulunamaz.
5. **Başarısız işlemler:** simülasyon bir unknot özel hatasıyla (ya da `create_invoice` içinde System 0 hatasıyla) düşüyorsa ve istek `attack: true` bayrağı taşıyorsa, işlem yalnızca ücret karşılığında `skipPreflight` ile zincire gönderilir. Saldırı panelinin Explorer bağlantısı böyle oluşur. Diğer başarısız simülasyonlar reddedilir. Böyle bir işlemin etkileri denetlenmediği ve zamana bağlı bir hata zincirde başarıya dönebildiği için (güvenlik incelemesi 1, M-1) işlem ComputeBudget dışında tek bir unknot talimatı taşır, hata o talimattadır ve bu talimat `init_cluster`, `open_round` ya da `settle_round` olamaz.
6. **Sınırlar:** IP ve küme başına istek sınırı (örnek başına bellekte; küme hesabı olmayan `accept_invoice` ve `set_ops_key` için anahtar Member hesabıdır, varsayılan küme başına dakikada 60, `UNKNOT_RELAY_CLUSTER_LIMIT_PER_MINUTE`); relayer bakiyesi 0,5 SOL altına düşerse yalnızca okuma modu ("Devnet is slow…" değil, açık bir mesaj).
7. **Kapsam dışı:** sunucunun kendi kurduğu işlemler (init_cluster, open_round, settle, tEURC musluğu) relayer politikasından geçmez; bunlar sabit şablonlar ve kullanıcıdan imza ya da veri almaz.

### (b) Kum havuzu anahtarları ve imza akışı

- **Tarayıcı:** üye başına `admin` ve `ops` anahtarı. 32 baytlık rastgele tohumdan `createKeyPairSignerFromPrivateKeyBytes` ile üretilir. `generateKeyPairSigner` kullanılmaz, çünkü WebCrypto anahtarını dışa aktarılamaz yapar ve saklanamaz. `localStorage['unknot:sandbox:v1']` içinde küme adresiyle saklanır (try/catch; yoksa yeni küme). `payout_owner = admin` (işlem ile çekim ayrımını gösterir). Tarayıcı anahtarları SOL tutmaz.
- **Sunucu (Vercel ortam değişkenleri, yalnızca devnet, birbirinden ayrı):** `OPERATOR` (tüm sandbox kümelerinin operatörü), `SOLVER`, `RELAYER` (tek ücret ödeyici), `FAUCET` (tEURC mint yetkisi). tEURC: 6 ondalıklı klasik SPL Token, dondurma yetkisi yok, bir kez `scripts/setup-mint.ts` ile oluşturulur; adresi `NEXT_PUBLIC_TEURC_MINT`.
- **"Create new cluster" akışı:**
  1. Tarayıcı 5 üyenin açık anahtarlarını, KDV numaralarını (`vat` ve `vat_hash`) ve adlarını `POST /api/sandbox/cluster` ile gönderir.
  2. Sunucu rastgele `cluster_id` ile `init_cluster`'ı kendisi gönderir (operatör imzalar, relayer öder). Ardından 5 `add_member` işlemini kurar ve operatör imzasıyla döndürür (üye başına `POST /api/operator/add-member`).
  3. Tarayıcı admin imzasını ekleyip `/api/relay`'e yollar; relayer doğrular, **son imzayı atar** ve gönderir. Kural: relayer her zaman en son imzalar.
  4. Tarayıcı 10 UBL dosyasını ayrıştırır ve `create_invoice` (satıcı ops) ile `accept_invoice` (borçlu ops) gönderir; işlem başına en fazla 2 talimat, relayer üzerinden.
  5. Zincir saatinden uygunluk geri sayımı (15 sn) → "Open round".
- **Tur:**
  1. `POST /api/operator/open-round`: sunucu, operatör olarak; çözücü = `SOLVER`.
  2. Tarayıcı 5 üye için `deposit_budget` gönderir (Tur 1'de 0, `source` yok).
  3. Fon süresi dolunca "Settle in one transaction" → `POST /api/solver/settle {round}`. Sunucu girdiyi zincirden **kendisi** kurar (`buildSolverInput`), çözer, çözücü olarak imzalar. Tarayıcıdan x kabul edilmez.
  4. Çekimleri herkes gönderebilir (relayer).
- **Tur 2 bütçesi:** "Fund wallets" → `POST /api/sandbox/fund {cluster, budgets?}` (kümenin `x-cluster-token` başlığı gerekir; faucet adlı bir rota yok). Sunucu her üyenin bütçesini zincirden hesaplar (kalan borcun %10'u, kuruşa aşağı yuvarlanmış; arayüzle aynı fonksiyon). Ops anahtarlarının ATA'larını açar (relayer öder) ve `FAUCET` ile `mint_to` yapar. Sınırlar: yalnızca operatörü sandbox operatörü olan kümeler; küme ve tur başına bir kez; üye başına en fazla 100.000 tEURC. Sonra open_round → deposit (ops imzalı `transfer_checked`).
- **Saldırı paneli:**
  - "Claim someone else's share": tarayıcı, saldırganın ATA'sına claim kurar.
  - "Exceed the budget": `POST /api/attack {cluster, round, scenario: "overbudget", record?}`. Sunucu, kötü niyetli çözücü olarak bütçeyi aşan bir settle imzalar.
  - "Slip in an ineligible invoice": tarayıcı tur içinde "ele geçirilmiş" ops anahtarıyla sahte fatura oluşturup kabul eder; `POST /api/attack {…, scenario: "ineligible"}` bu faturayı içeren bir settle imzalar.
  - "Register the same number again": tarayıcı aynı inv_key ile `create_invoice` gönderir.
  - `/api/attack` tek rotadır; `scenario` yalnızca `overbudget` ya da `ineligible` olabilir ve sunucu yalnızca bu iki sabit settle'ı imzalar. Diğer iki saldırı `/api/relay` üzerinden (`attack: true`) gider.
  - Her biri önce simüle edilir; "Record on-chain" seçilirse (a)-5 kuralıyla gönderilir. Sunucu yalnızca bu sabit saldırı türlerini imzalar.
- **Denetim:** `/audit?round=<tur adresi>` herkese açıktır (jeton gerekmez). Turu zincirden (hesaplar, MemberRound'lar, olaylar) yeniden hesaplar, girdiyi geriye doğru kurup çözücüyü yeniden çalıştırır ve 9 satırı doğrular; hepsi yeşilse AUDITED mührü görünür. Zincir okunamazsa satırlar gri (`unknown`) kalır.
- **Gerçek EURC turu:** `scripts/eurc-round.ts`, kullanıcının makinesindeki anahtarlarla (repoya girmez); 1/1000 ölçek (S7, §7-P7 kabul edildi).

#### Devnet kurulumu (28 Kas 2026)

Sunucu anahtarlarının hiçbiri ayrıca saklanmaz; hepsi deploy cüzdanından (`UNKNOT_DEPLOYER_KEYPAIR`) türetilir: `seed = sha256(deploy anahtarının 32 baytlık tohumu ‖ "unknot:" ‖ rol)`. Roller: `operator`, `solver`, `relayer`, `faucet`, `teurc-mint` (mint adresi için; böylece `scripts/setup-mint.ts` tekrar çalıştırılınca aynı mint'i bulur) ve `cluster-token-secret` (hash'in hex'i, HMAC sırrı). `node scripts/server-env.ts` bunları `app/.env.local`'a (gitignore'da, izin 600) `app/.env.example` değişken adlarıyla yazar. Deploy anahtarı kaybolursa tüm roller yeniden türetilebilir; ele geçerse hepsi ele geçmiş sayılır (yalnızca devnet).

| Rol | Public adres |
|---|---|
| deploy cüzdanı (program güncelleme yetkisi artık ayrı anahtarda: `docs/deploy.md`) | `Dt4THQxa2W4BW1GGAgxLpuqEkdeXqttLYKQrtxtJeWsX` |
| operator | `3dwdP7BbX4sfZw64hvrT4czwWH4S8hYeJEQpf74mrCWG` |
| solver | `2bDXnB2gds1p9J6LRjRrWzwMhNZGUMC5vECtwisfWQyZ` |
| relayer | `BJLHPHi8bE9PynsmerMApQPKvK4sJXzhbPd2CuQpsMEK` |
| faucet (tEURC mint yetkisi) | `9KwRH9L5d3RDHPXPwZ1FK7k8jEqTDYtwFgkLqYT7iJxV` |
| tEURC mint (6 ondalık, uzantısız, dondurma yok) | `BszfTaSy6Ler4ootNp41mTibhXNVLjfu8di3ojnZfAJ4` |

Program `EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k` devnet'e deploy edildi ve IDL zincire yüklendi. Uygulama program, mint ve adresleri `scripts/devnet.json`'dan okur (`NEXT_PUBLIC_TEURC_MINT` tanımlıysa o öncelikli).

### (c) Doğrulama sayfası: tam girdinin zincirden kurulması

Sunucunun settle'ı ile doğrulama sayfası **aynı** `packages/client/src/round-input.ts` modülündeki `buildSolverInput(snapshot, roundId)` fonksiyonunu çağırır. Çözücü ayarı her ikisinde de `{ maxInvoices: 6, limitMode: "oldest-first" }`.

- **Tur k:** Round hesabı (`cutoff_ts`, solver, durum, `total_x`).
- **Üyeler ve bütçeler:** `getProgramAccounts(dataSize = 98, memcmp offset 8 = round)` → MemberRound. `budget` fon süresinden sonra değişemediği için, settle anındaki bütçeye eşittir.
- **Faturalar:** `getProgramAccounts(dataSize = 202, memcmp offset 8 = cluster)`.
- **Tur k'daki kalan** (settle'dan hemen önce): `outstanding_k = outstanding_şimdi + Σ_{j ≥ k} x_j(fatura) + Σ (cutoff_k'dan sonraki InvoiceReduced tutarları)`. Not: k turunun kendi x'i de toplama girer; önerideki "sonraki turlar" ifadesi buna göre düzeltildi. Tur içinde reduce yasak olduğu için (`active_round == 0`) cutoff ile settle arasında kalan değişmez. `x_j` değerleri j ≥ k olan Settled turların RoundSettled olaylarından alınır: her round PDA için `getSignaturesForAddress` → settle işlemi → `Program data:` günlüğü → Codama olay çözücüsü.
- **Çapraz kontrol:** dokunulan her fatura için kurulan `outstanding_k`, olaydaki "önceki kalan"a eşit olmalı. Eşit değilse kontrol "unknown" olur, asla yeşil değil (DESIGN 7.11).
- **Uygunluk:** bugünkü durum Accepted (Accepted'dan çıkış yalnızca veto ile olur; veto, uygunluktan önce biter; dispute yazılırsa olaylarından geri alınır), `accepted_at + delay ≤ cutoff_k`, `due_ts ≤ cutoff_k`, `outstanding_k > 0`, borçlu ve satıcının tur k'da MemberRound'u var.
- **Gün:** `daysOverdue = floor((cutoff_k − due_ts) / 86400)`; due_ts ≤ cutoff olduğu için ≥ 0. Settle zamanı değil cutoff kullanılır, çünkü zincirde sabit ve iki taraf aynı değeri hesaplar.
- **Karşılaştırma:** `solve` → `toSettleArgs` → (fatura, x) listesi olaydakiyle birebir. Ek kontroller: Σnet = 0; her çekim = budget + net ≥ 0 ve Claimed olayıyla eşit; her x ≤ önceki kalan; Σx = `total_x`.

### (d) Kum havuzu pencereleri

| Parametre | Değer | Gerekçe |
| --- | --- | --- |
| `eligibility_delay_s` | 15 | SPEC alt sınırı; veto da gösterilebilir |
| `min_window_s` | 15 | |
| Fon penceresi | 30 sn | 5 deposit işlemi paralel ve otomatik (yaklaşık 2–5 sn); tEURC musluğu open_round'dan **önce** çalışır |
| **Kapanış penceresi** | **600 sn** | Video: iki saldırı (her biri simülasyon + kayıt yaklaşık 5–10 sn) + dürüst settle; jüri okuyup tıklarken birkaç dakika. Uzun pencerenin bedeli yok: her jüri kendi kümesini açıyor ve operatör (sunucu) Funding'deki turu her an iptal edebiliyor ("Abort round" ikincil düğmesi). Pencere dolarsa tur herkes tarafından iptal edilir ve bütçeler claim ile geri alınır |

Saldırı düğmeleri ve dürüst settle yalnızca `funding_deadline ≤ şimdi < settle_deadline` aralığında etkin olur (zincir saatine göre); bkz. §1.4.

## 7. SPEC değişikliği önerileri

SPEC'i yalnızca proje sahibi değiştirir. "Kabul edildi" olan maddeler SPEC'e işlenene kadar bu plan uygulanır; "Karar bekliyor" olanlar için kod, önerilen varsayılanla yazılır ve karar farklı çıkarsa düzeltilir.

| # | Öneri | Gerekçe | Önerilen varsayılan | Durum |
| --- | --- | --- | --- | --- |
| P1 | Member'a `name: [u8;32]` ve `vat: [u8;16]` (düz metin, gösterim için); `add_member`'da operatör yazar, üyenin admin imzası zaten talimatta var | "Satıcının doğrulanmış adı zincirden" ve kartta KDV no (S5) | Kabul | **Kabul edildi (27 Kasım)** |
| P2 | Olaylar: InvoiceReduced {invoice, amount, new_outstanding}, InvoiceVetoed, InvoiceDisputed {disputed}, MemberAdded | Doğrulama sayfasının geriye doğru kurulumu (S4) | Kabul | **Kabul edildi (27 Kasım)**: eksik olayların hepsi eklenir |
| P3 | settle_round verisinin biçimi: `legs: Vec<{debtor_mr: u8, seller_mr: u8, x: u64}>`; `n_mr = remaining − legs`; MemberRound sınırı 12 | Belirsizlik (S1, S13) | Kabul (çözücü zaten bu biçimde) | **Kabul edildi (27 Kasım)** |
| P4 | Gün tanımı `floor((cutoff_ts − due_ts)/86400)`; due_ts = DueDate 00:00 UTC; inv_key yılı = IssueDate yılı; çözücü `oldest-first` | S8, S9, §6c | Kabul | **Kabul edildi (27 Kasım)** |
| P5 | `ZeroAmount` hatası (amount ya da x = 0) | Hata listesinde karşılığı yok (S10) | Ekleme; yerine NotCentMultiple kullan (liste sabit kalsın) | **Karar verildi (27 Kasım)**: yeni hata yok, NotCentMultiple |
| P6 | (geri çekildi) | Peppol yanıtları arasında çelişki yok (S6) | — | **Geri çekildi** |
| P7 | Gerçek EURC turu 1/1000 ölçekli demo faturalarıyla | Musluk sınırı (S7) | Kabul; musluk sınırı bugün doğrulanır | **Kabul edildi (27 Kasım)** |
| P8 | Kum havuzu pencereleri: uygunluk 15, fon 30, kapanış 600 sn | §6d | Kabul | **Kabul edildi (27 Kasım)** |
| P9 | settle_round'da faturalar için de yazılabilirlik kontrolü; hata eşlemesi §1.5 | S2, S3 | Kabul | **Kabul edildi (27 Kasım)** |
| P10 | `dispute`/`undispute` tek talimat: `set_dispute(bool)` | Sade IDL | Kabul | **Kabul edildi (27 Kasım)** |

## 8. Açık riskler ve bugün doğrulanacaklar

1. **Devnet SOL:** program deploy (yaklaşık 2–3 SOL) + relayer (3–5 SOL). Musluk sınırları nedeniyle hemen toplanmaya başlanmalı.
2. **Anahtar saklama (S19):** deploy bulut oturumundan yapılır; program anahtarı ve deploy cüzdanı anahtarı ve yükseltme yetkisi anahtarı repoya girmez, bulut ortamının environment variables alanında `UNKNOT_PROGRAM_KEYPAIR`, `UNKNOT_DEPLOYER_KEYPAIR` ve `UNKNOT_UPGRADE_AUTHORITY_KEYPAIR` (JSON dizi) olarak saklanır; `scripts/cloud-setup.sh` bunları `target/deploy/unknot-keypair.json`, `~/.config/solana/id.json` ve `~/.config/solana/upgrade-authority.json` dosyalarına yazar (izin 600). Yükseltme yetkisi Vercel'e gitmez.
3. **anchor-litesvm 0.4.0 çalışma zamanı (27 Kasım, çözüldü):** LiteSVM 0.11 SBPF v3 programını yükleyemedi; testler doğrudan LiteSVM 0.15'e taşındı. SIMD-0312 (önceden fonlanmış PDA) LiteSVM 0.15'te çalışıyor (`test_prefunded_round_pda_ok`). Devnet SBPF v3 dağıtımını 1069. epoktan beri kabul ediyor.
4. **EURC devnet mint'inin token programı ve musluk sınırı:** `scripts/` içinde bir kontrol.
5. **Codama `renderers-js` sürümü ile `@solana/kit` ana sürümü** eşleşmeli; ilk `pnpm codama` çalıştırmasında sabitlenir.
6. **Public devnet RPC sınırları:** `SOLANA_RPC_URL` ile özel RPC; doğrulama sayfası yaklaşık 10–30 istekle çalışır.
