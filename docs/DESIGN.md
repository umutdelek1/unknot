Redesigned 29 Nov 2026, owner decision

# Unknot — Tasarım Kılavuzu ("The Ledger", "The Counting-House Desk" yenilemesiyle)

> **29 Kasım 2026 yenilemesi.** Sahip kararıyla gölge ve doku yasağı kaldırıldı: sayfa artık bir masa (`desk`), bölümler
> masaya konmuş kâğıt yapraklar (`Sheet`), kartlar yaprak üstündeki fişler (`slip`). Gerekçe `docs/design/DIRECTION.md`,
> kesin değerler `docs/design/PLAN.md`, bulgular `docs/design/AUDIT.md`. Önce/sonra görüntüleri: `docs/design/baseline/`,
> `docs/design/final/` (CLS ve taşma ölçümleri `report.json` içinde). Bu belge ile o üç belge çelişirse onlar geçerlidir.

Bu belge arayüzün tek kaynağıdır. Claude Code arayüz işlerinde (P13–P16, P22 ekran görüntüleri) bunu harfiyen uygular; burada yazmayan bir karar gerekiyorsa en sade seçeneği seçer ve "Kaçınılacaklar" listesine aykırı düşmez.

## 1. Fikir

Unknot bir muhasebe masasıdır: faturalar kâğıt fişlerdir, kayıtlar bir deftere yazılır, kapanan borca kaşe basılır, şirketler arasındaki borçlar birbirine dolanmış iplerdir ve Unknot o düğümü çözer.

Üç kelime: **basılı, kesin, sakin.** Ekran bir finans gazetesinin sayfası ve bir muhasebecinin defteri gibi görünür; bir kripto uygulaması gibi değil. Blokzincir arka plandadır: küçük bir "Verified on Solana" mührü ve her kaydın yanındaki işlem bağlantısı.

Jüri ekranı ilk gördüğünde şunu düşünmeli: "Bunu bir insan, bir fikirle tasarlamış."

## 2. İlkeler

1. **Masa, kâğıt ve mürekkep.** Sayfa keten bir masa; bölümler üzerinde duran kâğıt yapraklar, kartlar yaprak üstünde fişler. Üç yükseklik ve üç gölge (`shadow-sheet`, `shadow-slip`, `shadow-lift`), ışık yukarıdan (x = 0), gölge mürekkep tonunda. Mürekkebe (metin, ip, kaşe) asla gölge yok; cam, blur, glow yok.
2. **Rakam kahramandır.** Ekranın en büyük şeyi bir tutardır, ikon ya da görsel değil.
3. **Her ekranda tek eylem.** Bir ana düğme, gerisi ikincil.
4. **Hareket yalnızca anlam taşıdığında.** Kaşe basılır, ip çözülür, rakam sayar; başka animasyon yok.
5. **Gerçek veri.** Hiçbir rakam sabit yazılmaz; okunamayan veri gri "—" olur.

## 3. Renkler

| Ad | Değer | Kullanım |
| --- | --- | --- |
| `desk` | `#DCD6C8` | Sayfa zemini (keten masa) |
| `desk-deep` | `#CFC8B7` | Masthead altı, yaprak kenarları |
| `paper` | `#F8F5EE` | Yapraklar (bölümler) |
| `paper-raised` | `#FDFBF6` | Fiş, kart ve tablo zemini (kâğıt üstüne kâğıt) |
| `paper-sunk` | `#EFEAE0` | Seçili satır, giriş alanı zemini |
| `rule` | `#DDD5C4` | İnce çizgiler; kapanış sırasında mürekkebin altındaki solgun ip |
| `rule-strong` | `#B9AE96` | Tablo başlığı alt çizgisi, kenarlıklar, kapanmış faturanın kesikli izi |
| `rule-blue` | `#C9D3DC` | Defter satır çizgileri |
| `margin-red` | `#C4554A` | Defter kenar çizgisi (%45 opaklık) |
| `ink` | `#1F2633` | Ana metin, rakamlar, ipler (mavi-siyah defter mürekkebi) |
| `ink-muted` | `#545963` | İkincil metin, etiketler |
| `ink-faint` | `#7A7C79` | Yalnızca "—", devre dışı denetim ve yer tutucu |
| `green-ink` | `#14532D` | Tek vurgu: ana düğme, kapanan tutarlar, SETTLED kaşesi, doğrulama mührü, ipteki mürekkep |
| `green-wash` | `#E2ECE2` | Kapanan satır zemini (çok hafif) |
| `stamp-red` | `#B42318` | Yalnızca reddedilen işlem: REJECTED kaşesi, hata adı |
| `red-wash` | `#F6E3DF` | Reddedilen satır zemini |
| `amber-ink` | `#8A5A00` | Bekleyen durum: uygunluk geri sayımı, "pending" |

Kurallar:
- Sayfada aynı anda en fazla bir yeşil düğme.
- Kırmızı hiçbir zaman süs değildir; yalnızca zincirin bir işlemi reddettiğini gösterir.
- Kontrast (WCAG 2.1): ink/kâğıt 13.9:1, ink-muted/kâğıt 6.5:1, ink-muted/masa 4.9:1, kâğıt/green-ink 8.4:1, stamp-red/kâğıt 6.0:1. `ink-faint` (3.9:1) okurun ihtiyaç duyduğu bilgide kullanılmaz.
- Tek tema (açık). Koyu tema yapılmaz; zaman tek temayı eksiksiz yapmaya harcanır.

**Doku:** masada yatay lifli keten (feTurbulence, %7) ve %3 gürültü; yapraklarda %4 kâğıt dokusu (`paper-grain`). Kaşe ve ip mürekkebi `mix-blend-mode: multiply` ile kâğıdın içine işler. Hepsi satır içi SVG/CSS; görsel dosya yok.

## 4. Tipografi

| Rol | Yazı tipi | Ayar |
| --- | --- | --- |
| Başlık, büyük rakam | **Fraunces** (variable) | `opsz` 96–144, ağırlık 500–600, `SOFT` 0; rakamlarda `font-variant-numeric: lining-nums tabular-nums` |
| Metin, düğme, etiket | **IBM Plex Sans** | 400 / 500 / 600 |
| Tutar (metin içi ve tablo) | **IBM Plex Sans** | `amount` yardımcı sınıfı: `lining-nums tabular-nums`. Plex Mono binlik virgüle tam hücre verir ("€199 ,000"); Sans'ta rakamlar hizalı, virgül sıkı kalır |
| Adres, imza, saat, geri sayım, hata adı | **IBM Plex Mono** | 400 / 500; `tabular-nums` |

Hepsi `next/font/google` ile yüklenir. Inter ve sistem fontu kullanılmaz.

Ölçek (rem tabanı 16 px):

| Token | Boyut / satır | Yazı tipi | Örnek |
| --- | --- | --- | --- |
| `figure-hero` | 112 / 104 | Fraunces 600, opsz 144 | Küme ekranı: `€199,000` (€ işareti 0.55 em, yükseltilmiş, `ink-muted`) |
| `figure` | 88 / 88 | Fraunces 600 | Tur sonucu: `€37,900` (`display` bunun takma adı) |
| `figure-sm` | 54 / 60 | Fraunces 600 | Sürgü rakamları, karşılama önizlemesi |
| `title` | 64 / 64 | Fraunces 500 | Karşılama başlığı |
| `h1` | 44 / 48 | Fraunces 500 | Sayfa başlığı |
| `h2` | 30 / 36 | Fraunces 500 | Bölüm başlığı |
| `h3` | 18 / 24 | Plex Sans 600 | Kart başlığı |
| `body` | 16 / 24 | Plex Sans 400 | Metin |
| `small` | 14 / 20 | Plex Sans 400 | Yardımcı metin |
| `label` | 13 / 18 | Plex Sans 500, cümle düzeni | Alan etiketleri, gezinme |
| `colhead` | 11 / 16 | Plex Sans 600, büyük harf, 0.06 em | Yalnızca tablo sütun başlıkları ve önizleme rozetleri |
| `mono` | 15 / 22 | boyut; tutarlarda `amount` ile Plex Sans | Tablodaki tutarlar |
| `mono-small` | 13 / 18 | Plex Mono 400 | Adres ve imzalar (`7xKX…9fQa` biçiminde kısaltılır) |

Tutar biçimi: `€37,900` (İngilizce arayüz, binlik virgül, kuruş yalnızca sıfır değilse `€3,100.50`). Negatif net: `−€8,500` (gerçek eksi işareti U+2212).

## 5. Izgara ve boşluk

- 4 px tabanı; boşluklar 4, 8, 12, 16, 24, 32, 48, 64, 96.
- Demo çözünürlüğü 1440 × 900; tasarım 1280'de de bozulmaz. İçerik en fazla 1200 px, 12 sütun, 24 px aralık.
- Köşe yarıçapı: 3 px (giriş, düğme), 4 px (kart, fiş), 6 px (yaprak). Daha büyük yok.
- Kenarlık: 1 px `rule`; vurgu gerekiyorsa 1 px `rule-strong`. Gölgeler yalnızca §2'deki üç yükseklikte.
- **Yerleşim kararlılığı:** eşzamansız içeriğin yeri önceden ayrılır (`min-h`, sabit en-boy oranlı grafik kutusu, sabit genişlikli düğme ve saat yuvaları); hedef her ekranda CLS < 0.02.
- **Defter çizgileri:** büyük tablo ve fiş zeminlerinde 32 px aralıklı 1 px `rule` yatay çizgiler; sol kenarda 1 px `stamp-red` %40 opaklıkta dikey "kenar boşluğu çizgisi" (eski muhasebe defteri gibi). Yalnızca Ledger tablosunda.

## 6. Logo

Ayrıntılar, konseptler ve puanlar: `docs/brand/LOGO.md`.

- İşaret: tek bir ip önce "un" yazar, sonra düz bir çizgiye çekilir. Kilitli kullanımda (lockup) bu çizgi `unknot` kelimesinin taban çizgisidir.
- Kelime işareti: küçük harfle `unknot`, Fraunces 600 italik (opsz 36, SOFT 0), `ink`.
- Tek renk: `ink`, koyu zeminde `paper`. Logoda yeşil ya da kırmızı yok.
- Sayfa ilk yüklendiğinde ve her başarılı kapanışta ipin kuyruğundaki ilmek 600 ms içinde çözülür: ilmekli parça `stroke-dashoffset` ile silinirken düz çizgi çizilir. Azaltılmış harekette yalnızca düz çizgi.

## 7. Bileşenler

### 7.1 Masthead (üst şerit)
Gazete başlığı gibi, sabit yükseklik (1024 px ve üstü 72 px, altında 104 px): solda logo; ortada cümle düzeninde `Demo cluster · 467C…txYA · devnet`; sağda sabit genişlikli yuvalarda zincir saati (küme yokken boş), EN | TR, Start over ve "Verified on Solana" mührü. Altında 1 px `ink` çizgi, 2 px altında 1 px `ink` %25 (çift çizgi). Klavye için en başta bir "Skip to content" bağlantısı, odaklanınca görünür.

### 7.2 Hesap kartı (şirket)
- `paper-raised`, 1 px `rule`, 4 px köşe, 20 px iç boşluk.
- Sol üstte şirket monogramı: 40 px daire, 1 px `ink` çerçeve, içinde Fraunces baş harfler (mühür gibi).
- Şirket adı `h3`, altında KDV no `mono-small ink-muted`.
- Altta üç satırlık küçük defter: `Owes`, `Owed`, `Net`; tutarlar sağa yaslı `mono`. Net pozitifse `green-ink`, negatifse `ink`.
- İkon yok.

### 7.3 Fatura fişi (Invoice slip)
- Üst kenarı tırtıklı (CSS `mask` ile 8 px'lik yarım daire dişler) `paper-raised` dikdörtgen.
- Sol üst: `INVOICE` `label` + fatura no `mono`. Sağ üst: durum.
- Orta: `Seller → Debtor`, ok bir ince çizgi.
- Alt: büyük tutar (`h2`, Fraunces, tabular), altında vade ve "days overdue" (`small`).
- En altta kesik çizgili ayraç ve UBL hash'i (`mono-small ink-faint`).
- Durumlar: `Created` (ink-muted), `Accepted` (ink), `Eligible in 0:12` (amber-ink, geri sayım), `Vetoed` (çizili), `Settled` (SETTLED kaşesi üstünde), `Partially settled` (kalan tutar altında `green-ink`).

### 7.4 Kaşe (Stamp)
Arayüzün imzası.
- Dikdörtgen, 2 px çerçeve, iç içe 1 px ikinci çerçeve; içinde büyük harf Plex Mono 600, `letter-spacing 0.12em`.
- `SETTLED` → `green-ink`; `REJECTED · BudgetDeficit` → `stamp-red`; `VERIFIED` → `green-ink`, daire biçimli küçük mühür.
- Eğim −8° (SETTLED), −4° (REJECTED). Mürekkep hissi: SVG filtresiyle hafif aşınmış kenar (feTurbulence + feDisplacementMap, ölçek 2) ve %85 opaklık.
- Basılma animasyonu: 0 ms ölçek 1.4, opaklık 0 → 120 ms ölçek 0.96, opaklık 0.9 → 180 ms ölçek 1. Kartta 2 px aşağı itilme (baskı hissi). Ses yok.
- Birden çok fatura kapanırken kaşeler 90 ms arayla tek tek basılır.

### 7.5 Defter tablosu (Ledger)
- Sütunlar: `Date`, `Invoice`, `Seller`, `Debtor`, `Debit`, `Credit`, `Outstanding`, `Tx`.
- Başlık `label`, altında 1 px `ink` çizgi. Satır yüksekliği 32 px; satırlar arasında 1 px `rule`.
- Rakam sütunları sağa yaslı `mono`. Kapanan satır `green-wash` zemin, tutarın yanında küçük `✓` değil, küçük yeşil `SETTLED` mührü.
- `Tx` sütunu: `mono-small` kısaltılmış imza, tıklanınca Explorer (yeni sekme), yanında küçük ↗.
- Sol kenar boşluğu çizgisi (bkz. 5).

### 7.6 Tur rayı (Round rail)
Sayfanın solunda dikey bir adım listesi, defter kenarına yazılmış notlar gibi:
`I. Open` → `II. Fund` → `III. Solve` → `IV. Settle` → `V. Claim`
- Roma rakamları Fraunces; tamamlanan adım `green-ink` ve üstü ince çizgiyle çizili değil, yanında saat (`mono-small`) ve tx bağlantısı.
- Aktif adım `ink`, solunda 2 px `ink` dikey çizgi. Gelecek adımlar `ink-faint`.

### 7.7 Düğmeler
- Birincil: `green-ink` zemin, `paper` metin, Plex Sans 600 15 px, 44 px yükseklik, 2 px köşe. Üzerine gelince zemin 6 % koyulaşır; basılınca 1 px aşağı. Sayfada tek.
- İkincil: şeffaf, 1 px `ink` kenarlık, `ink` metin.
- Tehlikeli (yalnızca saldırı paneli): şeffaf, 1 px `stamp-red`, `stamp-red` metin, metnin önünde `⚠` değil, `ATTEMPT:` öneki.
- Yükleniyor: metin "Signing…" / "Confirming…", genişlik sabit kalır, döner simge yok; metnin altında 1 px `ink` çizgi soldan sağa dolar.

### 7.8 İp grafiği (Rope graph)
Videonun en akılda kalan sahnesi.
- Düz SVG, sabit `viewBox` (React Flow yok, ölçme yok, `fitView` yok; asla boyut değiştirmez). Beş mühür sabit bir beşgen üzerinde, adları iki satıra kadar, kâğıt renkli halo ile.
- Düğüm: monogram mührü, 56 px, altında gölge elipsi. İp ve mühürler klavyeyle odaklanır; altındaki tek satır okuma alanı seçileni sözle söyler.
- **Karşılama önizlemesi:** küme yokken aynı grafik demo dosyalarından (5 şirket, 10 fatura) "önizleme" diye çizilir. Sekme başına bir kez ipler düğüm halinde başlar ve ~1.5 sn'de beşgene oturur (150 ms bekleme, 1100 ms çözülme, 250 ms tutar ve adlar). Azaltılmış harekette doğrudan oturmuş grafik.
- Kenar: kübik bezier, iki düğüm arasında hafif sarkan bir ip. Kalınlık `2 + 8 × (kalan / en büyük kalan)` px, renk `ink`, uçta küçük ok yerine ipin ucunda 3 px nokta. Sarkma (slack) kalan tutarla ters orantılı: borç çoksa ip gergin, azaldıkça gevşer.
- Fatura tutarı kenarın ortasında `mono-small` etiket, `paper` zeminli küçük kutu.
- **Kapanış animasyonu** (RoundSettled olayından):
  1. Odak (200 ms): döngünün mühürleri koyulaşır, döngü dışındaki her şey %30'a iner.
  2. Mürekkep (640 ms): döngünün iplerinde `green-ink` mürekkep yürüme sırasıyla akar; altındaki ip `rule` tonuna solar, mürekkep ipten 1.5 px geniştir (1080p kayıtta orta karelerde açıkça görünür).
  3. Mürekkep bir ipi geçince etiketi yeni tutara döner ve yeşil `−€…` 8 px yükselip söner (560 ms).
  4. İnceltme (260 ms): kalınlık yeni kalana iner, ip gevşer; tamamen kapanan fatura kesikli `rule-strong` iz olur.
  5. Döngüler arası 80 ms (döngü başına 1180 ms). Bittiğinde logodaki düğüm açılır, büyük rakam sayar (600 ms), SETTLED kaşeleri 90 ms arayla basılır. Demo Tur 1 (iki döngü) toplam ~3.1 sn.
- `prefers-reduced-motion` açıksa animasyon atlanır, son durum gösterilir.

### 7.9 Likidite sürgüsü
- Tam genişlik ince ray (1 px `ink`), %0–%50 arası 5'er çentik ve altında `mono-small` yüzde etiketleri. Tutamaç 14 px dolu kare, `ink`.
- Sürgünün altında iki büyük rakam yan yana: `Debt closed` ve `Cash used` (`display` boyutunun 0.75'i), değişince sayarak geçer (250 ms).
- Sağ üstte `label` stilinde kesik çerçeveli rozet: `SIMULATION — NOTHING IS WRITTEN ON-CHAIN`.

### 7.10 Saldırı paneli ("Fraud desk")
- Sayfanın sağında `paper-raised` bir dosya kartı; başlık `Fraud desk` (h3) ve altında `small ink-muted` "Try to break the round. The program will refuse."
- Dört satır; her satırda saldırının bir cümlelik adı ve sağda tehlikeli düğme.
- Sonuç aynı satırın altında açılır: kırmızı REJECTED kaşesi + hata adı (`mono`) + bir cümle açıklama + "Simulated" ya da tx bağlantısı. Altında küçük not: "No balances changed." ve doğrulama için tur rakamlarının aynı kaldığı gösterilir.

### 7.11 Doğrulama sayfası ("Audit")
- Başlık: Fraunces `h1` "Audit this round", altında tur adresi `mono-small`.
- Kontroller bir denetim tutanağı gibi numaralı liste: `1.` `Net positions sum to zero` … sağda sonuç.
- Sonuç: geçti → küçük yuvarlak `VERIFIED` mührü (`green-ink`); kaldı → `FAILED` kaşesi (`stamp-red`); bilinmiyor → `ink-faint` "—" ve "unknown". Asla yeşil varsayılan yok.
- Her satırın altında kanıt: hesaplanan değerler `mono-small` ve Explorer bağlantısı.
- Hepsi geçerse en altta büyük, hafif eğik, daire biçimli mühür: `AUDITED · ROUND 2 · <tarih>`.

### 7.12 Boş, yükleniyor ve hata durumları
- Yükleniyor: içerik yerine defter çizgileri (`rule`), üstlerinde soldan sağa çok hafif dolan mürekkep (iskelet ekran, ama kâğıt gibi). Metin: "Reading the ledger…".
- Boş: ortalanmamış, sol hizalı tek cümle ve ikincil düğme. Örn. "No invoices yet. Upload a Peppol UBL file to start."
- RPC hatası: sayfanın üstünde `paper-sunk` şerit, `ink` metin "Devnet is slow to answer. Retrying in 3s." Kırmızı değil (kırmızı yalnızca program reddi).

### 7.13 Fatura yükleme
- Kesik çizgili (`rule-strong`, 6/4) büyük dikdörtgen; ortada değil, sol üstte `h3` "Drop a Peppol UBL invoice" ve `small` "XML, Peppol BIS 3 · amounts in EUR".
- Dosya bırakılınca alan bir fatura fişine dönüşür (7.3) ve alanlar tek tek "yazılır" (her alan 40 ms arayla görünür).

## 8. Ekranlar

### 8.1 Küme (Cluster)
```
┌ masthead ───────────────────────────────────────────────────────────┐
│ unknot ◦      CLUSTER · BRUSSELS SUPPLY CHAIN · DEVNET    12:04:31 ▣ │
╞═════════════════════════════════════════════════════════════════════╡
│ €199,000                       │  [ rope graph, 5 seals, 10 ropes ] │
│ outstanding across 10 invoices │                                    │
│ ───────────────────────────────│                                    │
│ [card M] [card S1] [card S2]   │                                    │
│ [card L] [card D]              │                                    │
├─────────────────────────────────────────────────────────────────────┤
│ LEDGER  (7.5, all invoices)                                          │
└─────────────────────────────────────────────────────────────────────┘
```
Ana eylem: `Open round` (yalnızca uygun fatura varsa etkin).

### 8.2 Tur (Round)
```
┌ rail ─┬ main ─────────────────────────────────────┬ fraud desk ─┐
│ I.  ✓ │ Round 2 · Funding closes in 0:24          │             │
│ II. ● │ €37,900   ← display, sayarak gelir        │ 4 attempts  │
│ III.  │ closed with €15,400 of cash               │             │
│ IV.   │ [rope graph — kapanış animasyonu]         │             │
│ V.    │ [budgets table] [liquidity slider]        │             │
│       │ [ Settle in one transaction ]  ← tek yeşil │             │
└───────┴───────────────────────────────────────────┴─────────────┘
```
Tur 1'de büyük rakamın altı: "closed with no cash at all."

### 8.3 Audit
Tek sütun, en fazla 760 px, gazete makalesi gibi okunur (7.11).

## 9. Hareket özeti

| Olay | Animasyon | Süre |
| --- | --- | --- |
| Kapanış | odak → ip mürekkebi → kalınlık → gevşeme → kesikli iz | 200 + 640 + 260 + 80 ms / döngü |
| Karşılama önizlemesi | düğümden beşgene | ~1.5 sn, sekme başına bir kez |
| Fatura kapandı | SETTLED kaşesi | 180 ms, 90 ms arayla |
| Saldırı reddi | REJECTED kaşesi + satır `red-wash` 600 ms sonra söner | 180 ms |
| Büyük rakam değişti | sayarak geçiş (ease-out) | 600 ms |
| Logo | düğüm açılır | 600 ms |
| Sayfa geçişi | yok (anında) | — |

Kütüphane: `motion` (Framer Motion). Hepsi `prefers-reduced-motion`'a uyar.

## 10. Metin tonu (İngilizce arayüz)

UI default English; optional Turkish via EN | TR toggle (owner decision, 28 Nov 2026).

- Kısa, kesin, muhasebeci gibi. "Settle in one transaction", "Claim €3,100", "Audit this round".
- Ünlem, emoji, "Awesome!", "Oops" yok. Hata mesajı ne olduğunu ve neyin değişmediğini söyler: "Rejected by the program: BudgetDeficit. No balances changed."
- Simülasyon her yerde "simulation" diye anılır.
- Yasak kelimeler: "first", "private", "anonymous", "provably optimal", "Peppol certified", "revolutionary", "seamless", "magic".

## 11. Kaçınılacaklar (kesin yasak)

Geçişli renkler (yalnızca defter kenar çizgisi ve sürgü dolgusunda keskin duraklı `linear-gradient` var) · mor/mavi/neon · parlayan kenarlar ve "glow" · buzlu cam / blur · §2'deki üç gölge dışında gölge, mürekkebe gölge · 8 px'ten büyük köşe · Inter, Poppins, sistem fontu · emoji ve ✨ · her kartın başında ikon · 3'lü özellik kartı ızgarası · ortalanmış hero ve geçişli başlık · karanlık tema · döner yükleme simgesi · React Flow varsayılan görünümü (ızgara, mini harita, kontroller) · konfeti · sabit yazılmış demo rakamları.

## 12. Uygulama notları

- Tailwind v4: renkler, fontlar ve ölçek CSS değişkeni olarak `app/globals.css` içinde `@theme` altında; bileşenlerde ham hex yok.
- shadcn/ui yalnızca erişilebilir ilkel parçalar için (Dialog, Tooltip, Slider'ın mantığı); görünümleri bu kılavuza göre tamamen yeniden stillendirilir. Varsayılan shadcn görünümü ekrana çıkmaz.
- Kâğıt dokusu, kaşe aşınması ve tırtıklı kenar SVG/CSS ile; görsel dosya kullanılmaz.
- Rakamlar (§4 ile aynı; `app/lib/format.ts`): iki `Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 })` biçimlendiricisi. Kuruş sıfırsa `minimumFractionDigits: 0` (`€3,100`), değilse `minimumFractionDigits: 2` (`€3,100.50`; tek haneli `€3,100.5` asla çıkmaz).
- Erişilebilirlik: tüm etkileşimler klavyeyle; odak halkası 2 px `ink` dış çizgi, 2 px boşluk; kaşelerin metni ekran okuyucuya `aria-label` ile verilir.

## 13. Bitirme kontrolü (her arayüz promptunun sonunda)

1. 1440 × 900'de Cluster, Round (Tur 1 ve Tur 2 sonrası), Fraud desk (bir red sonrası), Audit ekran görüntülerini al.
2. Kaynak kodda ara: `gradient` (yalnızca keskin duraklı iki yer), `blur`, `backdrop-blur`, `rounded-xl|2xl|3xl|full` (monogram dairesi hariç), `Inter`, `transition-all`; gölgeler yalnızca `shadow-sheet|slip|lift|inset|primary|dialog` tokenlarıyla.
3. Her ekranda tek yeşil düğme var mı, kırmızı yalnızca ret durumunda mı?
4. Ekrandaki her rakam zincirden mi geliyor (bir rakamı geçici olarak boz, ekranda "—" görmelisin)?
5. Ekran görüntülerini bu belgeyle kıyasla ve sapmaları listele; düzelt, tekrar al.
6. Geliştirme sunucusunda `node app/scripts/design-screenshots.mjs --out docs/design/<adım>`: her çekimde CLS < 0.02, yatay taşma yok, en fazla bir yeşil düğme. Üretim derlemesinde `/dev/fixtures/*` 404 döner.
7. Azaltılmış hareket, klavye yolu (atla bağlantısı → dil → gezinme → ana eylem), görünür odak, konsol hataları.
