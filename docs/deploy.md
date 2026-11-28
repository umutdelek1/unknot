# Deploy to Vercel (devnet sandbox)

Kısa ve adım adım. Yalnızca **iki** ortam değişkeni gerekir.

## Önce hazırla (bir kez)

1. `SOLANA_RPC_URL`: bir **devnet** RPC adresi (Helius, QuickNode vb. özel bir uç önerilir; herkese açık devnet hız sınırına takılır).
2. `UNKNOT_DEPLOYER_KEYPAIR`: deploy cüzdanının JSON dizisi (64 sayı). Terminalde göster ve kopyala:

   ```bash
   cat ~/.config/solana/id.json
   ```

   Çıktı `[12,34,...]` biçiminde tek satırdır. Köşeli parantezlerle birlikte kopyala.

Sunucu operatör, çözücü, relayer, faucet anahtarlarını ve küme jetonu sırrını bu anahtardan kendisi türetir
(`scripts/lib/keys.ts`, `sha256(seed ‖ "unknot:" ‖ rol)`). Hiçbir ek sır yok. Ağ etiketi `devnet`; sunucu devnet dışı bir RPC'yi reddeder.

## Vercel'de

1. [vercel.com/new](https://vercel.com/new) → **Import Git Repository** → `umutdelek1/unknot` → **Import**.
2. **Root Directory** satırında **Edit** → `app` seç → **Continue**.
3. **Framework Preset** `Next.js` olmalı. **Build and Output Settings**'e dokunma: `app/vercel.json` kurulum
   (`cd .. && pnpm install --frozen-lockfile`) ve derleme (`pnpm --filter @unknot/app build`) komutlarını verir.
   Node sürümü `app/package.json` içindeki `engines` (22.x) ile gelir. Proje ayarlarında **Node.js Version** `22.x` değilse onu seç.
4. **Environment Variables** bölümünü aç ve şu ikisini ekle (Production, Preview, Development hepsi işaretli):

   | Name | Value |
   | --- | --- |
   | `SOLANA_RPC_URL` | devnet RPC adresin |
   | `UNKNOT_DEPLOYER_KEYPAIR` | `[12,34,...]` (yukarıdaki JSON dizisi) |

5. **Deploy**'a bas. Bitince verilen adresi aç.
6. Kontrol: `https://<adresin>/api/sandbox/config` bir JSON döndürmeli: `program`, `relayer`, `mint`, `"network":"devnet"`.
   `relayer` adresine devnet SOL gönder (3–5 SOL yeter; 0,5 SOL altında sandbox salt-okunur olur).

Not: "Include source files outside of the Root Directory" ayarı (Project Settings → General) açık olmalı; varsayılan açıktır.
`scripts/` ve `packages/` klasörleri derleme için gerekir.

## Güvenlik notu

`UNKNOT_DEPLOYER_KEYPAIR` sunucuda çalışma anında okunur; tarayıcıya gitmez ve değişken adı `NEXT_PUBLIC_` ile başlamaz.
Yalnızca devnet anahtarı kullan.

**Vercel'deki deploy anahtarı artık programı yükseltemez.** Program `EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k`
için yükseltme yetkisi ayrı bir anahtardadır (`HuNjr1WzeNbDGhTXfSx9F4HqydSykhMNHKuPp83zxpJ`). Bu anahtarın JSON dizisi
Vercel'e **eklenmez**; yalnızca Claude bulut ortamının environment variables alanında
`UNKNOT_UPGRADE_AUTHORITY_KEYPAIR` olarak durur. `scripts/cloud-setup.sh` onu `~/.config/solana/upgrade-authority.json`
dosyasına yazar (izin 600). Vercel'den sızan bir anahtar yalnızca devnet tEURC ve relayer SOL'una erişir, program koduna değil.

Yükseltme (bulut oturumunda):

```bash
anchor build
scripts/upgrade-program.sh
```

Yetkiyi yeniden devretmek için yeni anahtar da imzalamalıdır (`--skip-new-upgrade-authority-signer-check` kullanılmaz):

```bash
solana program set-upgrade-authority EKint63YteFp17EZtBtJSTK7kjcAEGKvyE9haJVQri6k \
  --upgrade-authority ~/.config/solana/upgrade-authority.json \
  --new-upgrade-authority <yeni-anahtar.json>
```

## Sunucusuz ortam: sınırlamalar

Vercel aynı anda birden çok örnek çalıştırabilir; örnekler bellek paylaşmaz.

| Mekanizma | Nerede tutulur | İkinci örnekte etki |
| --- | --- | --- |
| `/api/sandbox/fund` "tur başına bir kez" | **Zincir**: ops hesaplarının ATA bakiyesi (> 0 ise `AlreadyFunded`), kapatılmış ATA'nın geçmişi (`AccountClosed`: relayer kirayı ikinci kez ödemez) ve `activeRound` | Korunur. Tek açık nokta: iki örnek aynı anda kontrolü geçerse iki kez basılabilir; bu yalnızca değersiz tEURC'dir, kapsam: istek başına üst sınır, IP başına 6/dk |
| Çift tıklama (`singleFlight`: open-round, settle, fund) | Bellek (örnek başına) | Yalnızca ek koruma. Asıl koruma zincirde: ikinci `open_round` `RoundAlreadyActive`, ikinci `settle` `WrongPhase` ile program tarafından reddedilir. Kaybedilen örnek en fazla bir işlem ücreti (yaklaşık 5.000 lamport) öder |
| IP hız sınırı (`limited`) | Bellek (örnek başına) | Etkin sınır örnek sayısı × değer olur |
| Küme başına relay sınırı (60/dk) | Bellek (örnek başına) | Aynı şekilde örnek sayısı × 60 |

Para kaybı olmaz çünkü:

- Her relay işlemi politika ile sınırlıdır: işlem başına en fazla 0,01 SOL relayer harcaması (`MAX_RELAYER_LAMPORTS_PER_TX`), simülasyon ve statik denetimden geçmeyen işlem imzalanmaz.
- Relayer bakiyesi 0,5 SOL altına inince relay **ve relayer'ın ödediği bütün sunucu rotaları** (cluster, add-member, fund, open-round, settle, attack) durur (`RELAYER_LOW_BALANCE`). En kötü durumda sandbox salt-okunur kalır; relayer'a SOL göndermek yeter.
- Kira geri gelmez (Invoice, Member, MemberRound kapanmaz), bu yüzden ziyaretçi başına harcama sınırlıdır (güvenlik incelemesi 2, H-1 ve M-4): küme başına en fazla 5 üye ve 30 fatura (zincirden sayılır, örnekler arasında geçerli), IP başına saatte en fazla 10 küme, kapatılmış ops ATA'sı faucet'ten yeniden açılmaz.
- Küme başına relay sınırı yalnızca simülasyondan geçen işlemleri sayar; başkasının kümesini adlandıran başarısız işlemler o kümeyi kilitleyemez (M-1).
- Faucet yalnızca değersiz devnet tEURC basar; üst sınır üye başına `min(100.000, kalan borç)`.
- Tüm kurallar (faz, tutar, sıra) programda zorunludur; sunucu bellek durumu bunları gevşetemez.

Sınırlama: hız sınırları dağıtık değildir. Kötü niyetli yoğun trafik, örnek sayısı kadar daha fazla işlem relay ettirebilir ve devnet SOL'u daha hızlı tüketebilir. Kalıcı çözüm paylaşılan depo gerektirir (ör. Upstash Redis); jüri koşuları için gereksizdir.
