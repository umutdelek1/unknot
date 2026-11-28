# Saldırı → test matrisi: sonuçlar

Bu dosya `node scripts/attack-matrix.ts` ile `cargo test -p unknot -- --show-output` çıktısından üretilir; elle düzenlenmez. Test dosyaları `programs/unknot/` altındadır. Satır numarası, saldırı ve engelleyen kontrol `docs/SPEC.md` "Saldırı → test matrisi" tablosundan; test, hata adı ve sonuç testlerin yazdığı `[attack-matrix]` satırlarından ve libtest'in sonuç satırlarından gelir.

**Hata adı:** testin gönderdiği ve reddedilen saldırı işlemlerinin hatası, ×N kaç işlem olduğunu gösterir. Her biri için hem hata kodu hem adı doğrulandı ve işlemden sonra kümenin, üyelerin, faturaların, turların, MemberRound hesaplarının, kasaların, ödeme hesaplarının ve testin eklediği hesapların (lamport + veri) bayt bayt aynı kaldığı kontrol edildi. "(Anchor)" ve "(System)": SPEC listesinde adı olmayan, Anchor'ın ya da System Program'ın kendi hatası (plan §1.5). "(ek)": SPEC tablosunda adı geçmeyen ek test. **Sonuç:** libtest sonucu, reddedilen işlem sayısı ve canlılık adımları.

| # | Saldırı | Engelleyen kontrol | Test dosyası::test adı | Hata adı | Sonuç |
| --- | --- | --- | --- | --- | --- |
| 1 | Başka üyenin payını kendine çekmek | claim hedefi == ATA(payout_owner), ilk kontrol | `tests/attacks.rs::test_claim_redirect_rejected` | `WrongPayoutAccount` ×4, `ConstraintSeeds` (Anchor) ×1 | ok · 5 red, hesaplar değişmedi |
| 2 | İkinci kez çekmek | claimed bayrağı | `tests/attacks.rs::test_double_claim_rejected` | `AlreadyClaimed` ×2 | ok · 2 red, hesaplar değişmedi |
| 3 | Bütçeyi aşan çözüm | net + Δ ≥ −budget | `tests/attacks.rs::test_overbudget_settle_rejected` | `BudgetDeficit` ×2 | ok · 2 red, hesaplar değişmedi |
| 4 | Aynı faturayı ya da aynı üye hesabını listeye iki kez koymak | İki liste de kesin artan sırada; her üye bir kez yazılır | `tests/attacks.rs::test_duplicate_invoice_rejected` | `AccountsNotSorted` ×1 | ok · 1 red, hesaplar değişmedi |
|  |  |  | `tests/attacks.rs::test_duplicate_member_rejected` | `AccountsNotSorted` ×1 | ok · 1 red, hesaplar değişmedi |
| 5 | Eski turun (çekilmemiş) üye hesabını kullanmak | mr.round == round | `tests/attacks.rs::test_old_member_round_rejected` | `WrongRound` ×1 | ok · 1 red, hesaplar değişmedi |
| 6 | Başka kümenin faturasını sokmak | inv.cluster == round.cluster + sahip/discriminator | `tests/attacks.rs::test_cross_cluster_invoice_rejected` | `WrongCluster` ×1 | ok · 1 red, hesaplar değişmedi |
| 7 | Kapanmış ve kısmen çekilmiş turu iptal etmek | İptal yalnızca Funding'den | `tests/attacks.rs::test_abort_settled_rejected` | `WrongPhase` ×2 | ok · 2 red, hesaplar değişmedi |
| 8 | x > kalan tutar | x ≤ outstanding | `tests/attacks.rs::test_exceeds_outstanding_rejected` | `ExceedsOutstanding` ×2 | ok · 2 red, hesaplar değişmedi |
| 9 | Kasa ATA'sini önceden oluşturup turu kilitlemek | Idempotent oluşturma + sahip ve mint kontrolü | `tests/attacks.rs::test_precreated_vault_ok` | `BadVault` ×1 | ok · 1 red, hesaplar değişmedi · başarılı: open_round adopts a vault created and funded in advance; deposit_budget, settle_round and claim in that round |
| 10 | Ele geçirilmiş anahtarla sahte borç | accepted_at + gecikme ≤ cutoff ve gecikme süresinde borçlu yöneticisinin vetosu (veto olmadan sahte borç yalnızca ertelenir) | `tests/attacks.rs::test_not_yet_eligible` | `NotYetEligible` ×2, `InvalidInvoiceStatus` ×1, `DeadlinePassed` ×1 | ok · 4 red, hesaplar değişmedi |
|  |  |  | `tests/attacks.rs::test_stolen_ops_key_rotated` (ek) | `Unauthorized` ×7, `NotDebtor` ×1 | ok · 8 red, hesaplar değişmedi |
| 11 | Vadesi gelmemiş fatura | due_ts ≤ cutoff | `tests/attacks.rs::test_not_due` | `NotDue` ×1 | ok · 1 red, hesaplar değişmedi |
| 12 | Aynı numarayla ikinci kayıt | Invoice PDA zaten var | `tests/attacks.rs::test_duplicate_invoice_number` | `AccountAlreadyInUse` (System) ×1 | ok · 1 red, hesaplar değişmedi |
| 13 | Başka satıcının fatura adresini kapmak | Tohumda satıcı Member adresi + imzacı == seller.ops_key | `tests/attacks.rs::test_invoice_squat_rejected` | `Unauthorized` ×2, `ConstraintSeeds` (Anchor) ×1 | ok · 3 red, hesaplar değişmedi |
| 14 | Kendine fatura | SelfInvoice | `tests/attacks.rs::test_self_invoice_rejected` | `SelfInvoice` ×1 | ok · 1 red, hesaplar değişmedi |
| 15 | Çözücü dışından kapanış | round.solver imzası | `tests/attacks.rs::test_nonsolver_settle_rejected` | `NotSolver` ×3 | ok · 3 red, hesaplar değişmedi |
| 16 | Sahte mint, kasa ya da token programı | Anchor kısıtları (cluster.mint, ATA, program kimliği) | `tests/attacks.rs::test_wrong_mint_rejected` | `UnsupportedMint` ×4, `BadVault` ×4, `WrongPayoutAccount` ×1 | ok · 9 red, hesaplar değişmedi |
|  |  |  | `tests/attacks.rs::test_fake_token_program_rejected` | `InvalidTokenProgram` ×8, `InvalidProgramId` (Anchor) ×2 | ok · 10 red, hesaplar değişmedi |
| 17 | Kuruş katı olmayan x | NotCentMultiple | `tests/attacks.rs::test_sub_cent_rejected` | `NotCentMultiple` ×6 | ok · 6 red, hesaplar değişmedi |
| 18 | Tur sırasında fatura tutarını düşürmek | Atomik kapanışta x ≤ outstanding o an kontrol edildiği için güvenli; active_round kuralı yalnızca çözücünün anlık görüntüsü için | `tests/attacks.rs::test_reduce_then_settle_fails_cleanly` | `RoundAlreadyActive` ×1, `ExceedsOutstanding` ×1 | ok · 2 red, hesaplar değişmedi |

**Özet:** 18/18 satır geçti · 21 test · 66 reddedilen saldırı işlemi, hiçbiri hesap değiştirmedi.

## cargo test özeti

```
src/lib.rs: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
tests/attacks.rs: ok. 21 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
tests/checks.rs: ok. 24 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
tests/flow.rs: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
doc-tests: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```
