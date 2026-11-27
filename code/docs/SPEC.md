# Unknot — Hackathon Şartnamesi ve Planı

Nov 26, 2026 · @umut

## Özet ve kapsam

Unknot, bir tedarik zinciri kümesindeki şirketlerin borçlu tarafın onayladığı faturalarını mümkün olan en az nakitle karşılıklı kapatmasını sağlar; mahsubun doğruluğunu bir operatöre ya da donanıma güvenmeden yalnızca Solana programı denetler. Bu belge 27–29 Kasım'da yazılacak sürümün tek kaynağıdır; raporun Ek AB–AJ bölümlerindeki tüm bulgular buraya işlendi.

**Tek cümle:** Üç şirketin birbirine 260 avro borcu var; kapanmak için 20 avro yeter ve Solana o 20 avronun yanlış şirkete gitmesini imkânsız kılar.

**Ad:** Unknot (okunuşu "an-nat"; eski çalışma adı TAKAS). Bir tedarik zincirindeki borçlar birbirine dolaşmış bir düğümdür; Unknot onu çözer. Matematikte de "unknot", hiç dolaşıklığı olmayan basit döngüdür. Slogan: *"Unknot — untie supply-chain debt. €260 of invoices settled with €20, verifiable on Solana."* Repo ve program adı: unknot.

| Kapsam | İçerik |
| --- | --- |
| **Yazılacak (Must)** | Anchor programı (10 talimat, tur tek işlemde kapanır), deterministik çözücü, Peppol BIS 3 UBL ayrıştırıcı, web arayüzü (5 firma için tarayıcı anahtarları), "Bu turu doğrula" sayfası, saldırı testleri, devnet deploy |
| **Zaman kalırsa (Should/Could)** | Likidite sürgüsü ve canlı borç grafiği (Should, cuma kapısından hemen sonra ilk iş); Peppol "ödendi" yanıt dosyası (Could); tutar düşürme, itiraz bayrağı, eşik üstü eş-imza, üye askıya alma, Supabase'de mahsup bildirimi PDF'i, telefonla (MWA) kabul |
| **Yalnızca slayt / README** | Belçika pazarı, Cycles karşılaştırması, çerçeve sözleşme ve lisans yolu, gizlilik yol haritası, ödeme hesabı değişikliğinde gecikme, çözücü yarışması, Peppol Invoice Response |
| **Yapılmayacak** | Çoklu para birimi, KSeF, gizli transfer, gerçek Peppol erişim noktası bağlantısı, mainnet |

**Konumlandırma:** "Mahsup matematiği Fleischman–Dini ve Cycles'ın MTCS çalışmasıyla kanıtlandı. Biz onu Avrupa'nın zorunlu e-faturasına bağlıyor ve Solana'da herkesin denetleyebileceği hale getiriyoruz. İlk pazar Belçika, sonra ViDA ile AB."

## Aktörler, güven ve tehdit modeli

Program parayı ve borç kayıtlarını korur; operatör yalnızca kimlik ve üyelik konusunda güvenilirdir ve bu README'de açıkça yazılır.

| Aktör | Anahtar | Yapabildiği | Yapamadığı |
| --- | --- | --- | --- |
| Operatör (ticaret odası ya da ana firma) | Tek anahtar (demo), çoklu imza (üretim) | Küme kurar; üye ekler (üyenin yönetici imzasıyla birlikte); tur açar ve çözücü atar; üyeyi askıya alır | Para taşımak, fatura değiştirmek, üyenin ödeme sahibini değiştirmek, kapanmış turu geri almak |
| Üye yöneticisi (CFO) | Yönetici anahtarı | Üyeliği onaylar, ödeme sahibini seçer; uygunluk süresinde veto eder, eşik üstü kabulü eş-imzalar | Başka üyenin faturasına dokunmak |
| Üye işlem anahtarı (muhasebe / telefon) | İşlem anahtarı | Fatura oluşturur ve kabul eder, bütçe yatırır | Borçlu olmadığı faturayı kabul etmek |
| Çözücü | Turda sabitlenen anahtar | Turu tek işlemde kapatır (settle\_round); geçerli çözümler arasında hangi alacaklının nakit alacağını seçer, bu yüzden hedef deterministik ve doğrulama sayfası sonucu yeniden üretir | Parayı bir üyenin kendi alacağı dışında bir yere göndermek, bütçe aşımı, fatura tavanını aşmak, başka kümenin faturasını kullanmak |
| Herkes | Herhangi bir cüzdan | Süresi dolan turu iptal eder, çekimi tetikler (para yine sabit hesaba gider), turu doğrular | Parayı kendine yönlendirmek |

**Tehdit modeli (kapsanan):** sahte borç enjeksiyonu (ele geçirilmiş işlem anahtarı), parayı başka üyeye yönlendirme, bütçe aşımı, aynı faturanın iki kez kullanılması (aynı turda, iki turda, aynı numarayla ikinci kayıt), çift çekim, kapanmış turun iptali, yinelenen hesapla net bozma, başka kümenin faturasını ya da eski turun üye hesabını kullanma, kasa adresini önceden oluşturarak turu kilitleme, sahte mint/kasa/token programı, çözücü dışındakinin kapanış yapması.

**Kapsam dışı (açık sınırlama):** operatörün sahte firma kaydetmesi (operatör güvenilir); program güncelleme yetkisi (hackathon'da ekipte, üretimde çoklu imza ya da dondurulur); gizlilik (graf ve tutarlar herkese açık, takma adlılık iddia edilmez); hukuki sönüm (çerçeve sözleşme gerekir); Circle'ın kasa hesabını dondurması (her tur ayrı kasa, kısa tur); işlem ücretleri ve kiralar (demoda sunucu taraflı bir ödeyici hesap, relayer, öder); fatura numarası normalizasyonu istemcide yapıldığı için aynı fatura farklı yazımla yeniden kaydedilebilir, asıl savunma borçlu onayıdır.

## Hesap yapıları

Beş program hesabı ve tur başına bir kasa var; fatura ve tur hesapları hiçbir zaman kapatılmaz, çünkü kapatılırlarsa aynı adres yeniden oluşturulabilir ve eski turun sonucu okunamaz.

| Hesap | Tohumlar | Alanlar | Not |
| --- | --- | --- | --- |
| Cluster | "cluster", operatör, cluster\_id (u64) | operator, mint, token\_program, eligibility\_delay\_s (≥ 15), min\_window\_s, round\_counter, active\_round (0 = yok), bump | mint ve token programı kuruluşta sabitlenir |
| Member | "member", cluster, vat\_hash | cluster, vat\_hash = sha256(normalize(KDV no)), admin, ops\_key, payout\_owner, status (Active / Suspended), bump | Aynı KDV numarası kümede iki kez kaydedilemez |
| Invoice | "inv", cluster, satıcı Member adresi, inv\_key | **cluster**, inv\_key, seller, debtor (Member adresleri), amount, outstanding, due\_ts, ubl\_hash, status (Created / Accepted / Vetoed / Disputed), accepted\_at, bump | inv\_key = sha256(normalize(fatura no) ‖ 0x00 ‖ yıl). Satıcı adresi tohumda olduğu için başka satıcı bu adresi kapamaz |
| Round | "round", cluster, round\_id (u64) | **cluster**, id, state (Funding / Settled / Aborted), solver, cutoff\_ts, funding\_deadline, settle\_deadline, total\_budget, total\_x, bump | round\_id = ++round\_counter; çağıran seçemez |
| MemberRound | "mr", round, member | **round**, member, budget, net (i128), claimed, bump | deposit\_budget ile açılır, aynı turda tekrar yatırım (artırma) serbest; kirayı relayer öder |
| Kasa | ATA(Round adresi, cluster.mint, cluster.token\_program) | Token hesabı | open\_round'da idempotent oluşturulur; sahibi Round PDA'sı ve mint doğrulanır (önceden oluşturulmuş olması turu kilitleyemez) |

**Geri bağlantılar zorunlu:** Invoice.cluster, Round.cluster ve MemberRound.round alanları olmadan başka kümede açılmış bir tur ya da eski bir turun üye hesabı kapanışa sokulabilir (bağımsız denetimin iki kritik bulgusu).

**Olaylar (events):** InvoiceCreated, InvoiceAccepted, BudgetDeposited, RoundSettled {round, her fatura için (adres, x, önceki kalan), total\_x}, Claimed {round, member, tutar}, RoundAborted. Doğrulama sayfası bunları okur.

**Tutar biçimi:** Tüm tutarlar 6 ondalıklı u64 (EURC ile aynı). Fatura tutarı ve her x\_i kuruş katı olmalı (değer % 10.000 == 0). UBL'den yalnızca LegalMonetaryTotal/PayableAmount okunur; para birimi EUR değilse fatura reddedilir; Credit Note belgesi aynı satıcının faturasının kalan tutarını düşürür (Should).

**Normalizasyon:** KDV no büyük harf, boşluk ve noktalama silinmiş ("BE 0123.456.789" → "BE0123456789"); fatura no büyük harf, baştaki ve sondaki boşluklar silinmiş. Aynı kural istemcide ve testlerde tek fonksiyondan gelir.

## Talimatlar

Demo için 10 talimat yeterli (veto, sahte borç savunmasının parçası olduğu için Must'a alındı: veto olmadan uygunluk gecikmesi sahte borcu yalnızca erteler): tur tek bir settle\_round işleminde kapanır, bu yüzden taahhüt, parti, sonuçlandırma ve bekleyen-mahsup alanları tamamen kalktı (bağımsız denetimin önerisi; demo turlarının her biri 6 faturayı kapatır ve tek işleme sığar). Anchor kısıtları PDA tohumlarını, mint'i ve token programını doğrular; remaining\_accounts ile gelen hesapları Anchor doğrulamadığı için program her birini elle kontrol eder. Tüm init talimatlarında kirayı ve ücreti ayrı bir payer (relayer) öder; aritmetik checked.

| # | Talimat | Öncelik | İmzacı | Kontroller | Etki |
| --- | --- | --- | --- | --- | --- |
| 1 | init\_cluster | Must | Operatör (+ payer) | mint.owner == SPL Token (Token-2022 yalnızca hiç uzantısı yoksa); eligibility\_delay\_s ≥ 15; min\_window\_s > 0 | Cluster oluşur |
| 2 | add\_member | Must | Operatör + üyenin admin anahtarı (+ payer) | Aynı vat\_hash yok | Member: Active, payout\_owner sabit |
| 3 | create\_invoice | Must | Satıcının ops\_key'i (+ payer) | Satıcı ve borçlu Active ve member.cluster == cluster; satıcı ≠ borçlu; tutar > 0 ve kuruş katı | Invoice: Created, cluster ve inv\_key yazılır, outstanding = amount |
| 4 | accept\_invoice | Must | Borçlunun ops\_key'i | status == Created; imzacı == debtor.ops\_key | Accepted, accepted\_at = şimdi |
| 5 | open\_round | Must | Operatör (+ payer) | active\_round == 0; fon ve kapanış pencereleri ≥ min\_window\_s; settle\_deadline > funding\_deadline | round\_id = ++round\_counter; Round: Funding, cluster, cutoff\_ts = şimdi, solver sabit; kasa ATA'si idempotent oluşturulur, sahibi ve mint'i doğrulanır; active\_round = round\_id |
| 6 | deposit\_budget | Must | Üyenin ops\_key'i (+ payer) | Round Funding ve şimdi < funding\_deadline; üye Active ve member.cluster == round.cluster; MemberRound yoksa açılır, varsa mr.round == round ve mr.member == member; tutar ≥ 0 | Tutar 0 ise transfer yok, kaynak hesap gerekmez; tutar > 0 ise transfer\_checked, bütçe kasa bakiyesindeki artışla kaydedilir |
| 7 | settle\_round | Must | round.solver | Round Funding; funding\_deadline ≤ şimdi < settle\_deadline. remaining\_accounts: önce MemberRound'lar, sonra faturalar, her iki liste kesin artan adres sırasında (tekrar imkânsız), en fazla 6 fatura. Her MemberRound: sahibi program, discriminator, mr.round == round, yazılabilir. Her fatura: sahibi program, discriminator, inv.cluster == round.cluster, Accepted, accepted\_at + gecikme ≤ cutoff, due\_ts ≤ cutoff, 0 < x ≤ outstanding, x kuruş katı, verilen indekslerdeki MemberRound'ların member'ı faturanın debtor ve seller'ı. Netler bellekte toplanır; her üye için net + Δ ≥ −budget; ΣΔ == 0 | Her fatura outstanding −= x; her MemberRound bir kez yazılır (net += Δ); Settled, total\_x; active\_round = 0; RoundSettled olayı (önceki kalanlarla) |
| 8 | claim | Must | Herkes (+ payer) | Hedef adres kısıtı ilk kontrol: hedef == ATA(member.payout\_owner, mint, token\_program). Round Settled ya da Aborted; claimed == false | Tutar = budget + net (Settled) ya da budget (Aborted). Tutar 0 ise yalnızca claimed = true (ATA açılmaz); değilse ATA idempotent açılır ve round PDA imzasıyla transfer\_checked; Claimed olayı |
| 9 | abort\_round | Must | Herkes (şimdi ≥ settle\_deadline) ya da operatör (her an, Funding'de) | State == Funding | Aborted; active\_round = 0; RoundAborted olayı |
| 10 | veto\_invoice | Must | Borçlunun admin anahtarı | Accepted; şimdi < accepted\_at + gecikme | Vetoed |
| 11 | reduce\_invoice | Should | Satıcının ops\_key'i | active\_round == 0 (çözücünün anlık görüntüsü bozulmasın diye; güvenlik için değil); 0 < tutar ≤ outstanding; kuruş katı | outstanding −= tutar |
| 12 | set\_ops\_key | Should | Üyenin admin anahtarı | Üye Active | ops\_key değişir (çalınan işlem anahtarı için) |
| 13 | dispute / undispute | Could | Borçlunun ops\_key'i | active\_round == 0 | Disputed ↔ Accepted |
| 14 | set\_member\_status | Could | Operatör | — | Active ↔ Suspended; yalnızca sonraki turlara katılımı etkiler, çekim her zaman açık |

**Ölçekleme yolu (yalnızca README):** 6'dan fazla faturalı turlar için çok partili sürüm: çözücü çözümün özetini taahhüt eder, partiler zincirleme özetle gelir, faturalar bekleyen-mahsup alanı ve finalize talimatıyla güncellenir. Bu tasarım raporun Ek AJ bölümünde ve bu belgenin önceki sürümünde sınandı.

**Bir turdaki sıra:** open\_round → arayüz kümenin tüm üyeleri için deposit\_budget gönderir (bütçesi olmayanlar 0 ile; katılmayan üyenin faturaları tura giremez ve arayüz bunu gösterir) → funding\_deadline sonrası çözücü tek settle\_round → her üye için claim.

**Hata kodları (arayüzde adıyla gösterilir):** InvalidTokenProgram, UnsupportedMint, SelfInvoice, NotCentMultiple, NotDebtor, Unauthorized, MemberNotActive, WrongCluster, InvalidInvoiceStatus, RoundAlreadyActive, WindowTooShort, WrongPhase, DeadlinePassed, DeadlineNotReached, NotSolver, AccountsNotSorted, TooManyInvoices, InvalidAccount (sahip/discriminator), WrongRound, MemberMismatch, NotYetEligible, NotDue, ExceedsOutstanding, BudgetDeficit, NonZeroNetSum, AlreadyClaimed, WrongPayoutAccount, BadVault, MathOverflow. Aynı numarayla ikinci kayıt System Program'ın "already in use" hatasını verir; arayüz bunu "DuplicateInvoice" olarak gösterir.

## Değişmezler ve durum makinesi

Programın her adımdan sonra koruduğu yedi şart var; bunlardan biri bozulursa işlem geri alınır. Tek işlemli kapanışın Python modelinde (iki küme, hesap ikamesi saldırıları dahil) tüm kurallar açıkken 400 denemede 4.795 tur kapandı ve hiçbir şart bozulmadı (Sınama bölümü).

1. **Token korunumu:** kasalar + cüzdanlar toplamı değişmez; hiçbir token üye dışı bir hesaba gitmez.
2. **Kasa yeterliliği:** her turda kasa ≥ 0; Settled turda çekimlerin toplamı = total\_budget (çünkü Σnet = 0).
3. **Bütçe sınırı:** Settled turda her üye için net ≥ −budget.
4. **Net toplamı:** Settled turda Σnet = 0.
5. **Ödenen = sönen:** settle\_round bir faturadan düştüğü x'i aynı işlemde, aynı tutarla netlere yazar; ikisi ayrı gerçekleşemez.
6. **Kalan ≥ 0:** hiçbir faturanın kalan tutarı eksiye düşmez.
7. **Tek çekim:** her üye her turda en fazla bir kez çeker, yalnızca kendi ödeme sahibinin ATA'sına.

&#91;embedded content: tur durum makinesi · 3 durum, 2 son durum\]

Settled ve Aborted son durumdur; birinden diğerine geçiş yoktur ve üyeler çekimlerini istedikleri zaman yapar. Tur hesabı hiç kapatılmaz.

## Saldırı → test matrisi

Repoda her saldırı için ayrı, yönlendirilmiş bir test olacak; rastgele test tek başına yetmez (önceki modelde bir hatayı 800.000 rastgele adım bulamadı, tek senaryo anında buldu). Son sütun, o kontrol kapatıldığında tek işlemli kapanış modelinin bulduğu ihlaldir.

| # | Saldırı | Engelleyen kontrol | Test | Kontrol kapalıyken modelde |
| --- | --- | --- | --- | --- |
| 1 | Başka üyenin payını kendine çekmek | claim hedefi == ATA(payout\_owner), ilk kontrol | test\_claim\_redirect\_rejected | Saldırgana 200 birim gitti |
| 2 | İkinci kez çekmek | claimed bayrağı | test\_double\_claim\_rejected | Kasa açığı (58 istendi, 22 vardı) |
| 3 | Bütçeyi aşan çözüm | net + Δ ≥ −budget | test\_overbudget\_settle\_rejected | Kasa açığı (162 istendi, 40 vardı); ΣΔ == 0 tek başına yakalamadı |
| 4 | Aynı faturayı ya da aynı üye hesabını listeye iki kez koymak | İki liste de kesin artan sırada; her üye bir kez yazılır | test\_duplicate\_invoice\_rejected, test\_duplicate\_member\_rejected | Fatura kalanı eksiye düştü |
| 5 | Eski turun (çekilmemiş) üye hesabını kullanmak | mr.round == round | test\_old\_member\_round\_rejected | Kasa açığı (27 istendi, 19 vardı) |
| 6 | Başka kümenin faturasını sokmak | inv.cluster == round.cluster + sahip/discriminator | test\_cross\_cluster\_invoice\_rejected | Modelde üye eşleşmesi yakaladı; savunma katmanı olarak zorunlu |
| 7 | Kapanmış ve kısmen çekilmiş turu iptal etmek | İptal yalnızca Funding'den | test\_abort\_settled\_rejected | Kasa açığı (40 istendi, 21 vardı) |
| 8 | x > kalan tutar | x ≤ outstanding | test\_exceeds\_outstanding\_rejected | Fatura kalanı eksiye düştü |
| 9 | Kasa ATA'sini önceden oluşturup turu kilitlemek | Idempotent oluşturma + sahip ve mint kontrolü | test\_precreated\_vault\_ok | — (canlılık) |
| 10 | Ele geçirilmiş anahtarla sahte borç | accepted\_at + gecikme ≤ cutoff ve gecikme süresinde borçlu yöneticisinin vetosu (veto olmadan sahte borç yalnızca ertelenir) | test\_not\_yet\_eligible | — (politika kuralı) |
| 11 | Vadesi gelmemiş fatura | due\_ts ≤ cutoff | test\_not\_due | — (politika kuralı) |
| 12 | Aynı numarayla ikinci kayıt | Invoice PDA zaten var | test\_duplicate\_invoice\_number | — |
| 13 | Başka satıcının fatura adresini kapmak | Tohumda satıcı Member adresi + imzacı == seller.ops\_key | test\_invoice\_squat\_rejected | — |
| 14 | Kendine fatura | SelfInvoice | test\_self\_invoice\_rejected | — |
| 15 | Çözücü dışından kapanış | round.solver imzası | test\_nonsolver\_settle\_rejected | Para kaybı yok; adalet sorunu |
| 16 | Sahte mint, kasa ya da token programı | Anchor kısıtları (cluster.mint, ATA, program kimliği) | test\_wrong\_mint\_rejected, test\_fake\_token\_program\_rejected | — |
| 17 | Kuruş katı olmayan x | NotCentMultiple | test\_sub\_cent\_rejected | — |
| 18 | Tur sırasında fatura tutarını düşürmek | Atomik kapanışta x ≤ outstanding o an kontrol edildiği için güvenli; active\_round kuralı yalnızca çözücünün anlık görüntüsü için | test\_reduce\_then\_settle\_fails\_cleanly | İhlal yok |

Çekirdek üçlü: 1, 3 ve 5 numaralı testler cuma akşamı geçmiyorsa demo yapılmaz; önce onlar düzeltilir. Tek işlemli kapanış sayesinde 3 ve 10 numaralı saldırılar demo turunun içinde, dürüst kapanıştan önce denenebilir: reddedilen işlem hiçbir şeyi değiştirmez.

## Çözücü ve demo verisi

Ekibin döngü algoritması, maliyetli hale getirilip grafa bir "kasa" düğümü eklenince en iyi çözümü tam olarak bulur: demo verisinde doğrusal programlamayla aynı x değerlerini verdi. Sıralı iki turla 199.000 avro borcun 70.900 avrosu (%36) toplam 15.400 avro nakitle kapanıyor; her tur tam 6 faturaya dokunuyor ve tek işleme sığıyor.

**Model.** Her fatura borçludan alacaklıya bir kenar; kapasitesi kalan tutar, maliyeti −(W + vadeden bu yana gün), W = 10.000. Kasa düğümü K'den her üyeye bütçesi kadar kapasiteli, her üyeden K'ye sınırsız kenar, ikisi de sıfır maliyetli. Bu graftaki her dolaşım geçerli bir mahsuptur. Algoritma: artık grafta Bellman-Ford ile negatif maliyetli döngü bul, en dar kenar kadar akış gönder, döngü kalmayana kadar tekrarla (Klein'ın döngü iptali). Ekibin prototipindeki döngü bulma bu adımın ta kendisi; eklenen yalnızca maliyet ve kasa düğümü.

**Neden tek hedef:** W, bir avroluk ek kapanışı her yaş farkından daha değerli kılar; böylece tek hedef hem "en çok kapanış" hem "en eski fatura önce" kuralını uygular. Bu bir ağ akışı problemi olduğu için tam sayı kuruş girdide sonuç da tam sayıdır; yuvarlama gerekmez ve Σnet = 0 ile bütçe sınırı bozulmaz. Testlerde LP (HiGHS) kıyas olarak kullanılır: iki çözümün hedef değeri eşit olmalı. Eşit hedefli iki çözüm arasında seçim döngü arama sırasıyla belirlenir; bu sıra fatura adresine göre sabitlenir.

**Çıktı:** (fatura adresi, x) listesi adres sırasıyla, tur başına en fazla 6 fatura (daha fazlası çok partili sürümü gerektirir; README'de ölçekleme yolu). Çözücü TypeScript'e taşınır ve sunucuda da tarayıcıda da aynı kodla çalışır; doğrulama sayfası onu yeniden çalıştırıp zincirdeki RoundSettled olayıyla karşılaştırır. Taahhüt özetine gerek kalmadı: çözüm tek işlemle zincire yazılıyor.

**Demo faturaları (Belçika kümesi, hepsi vadesi geçmiş, kurgusal):**

| Borçlu | Alacaklı | Tutar (avro) | Vadeden bu yana (gün) |
| --- | --- | --- | --- |
| S2 (tedarikçi 2) | M (üretici) | 6.000 | 45 |
| M | S1 (tedarikçi 1) | 48.000 | 40 |
| D (dağıtıcı) | M | 62.000 | 35 |
| S1 | S2 | 12.000 | 30 |
| M | S2 | 31.000 | 25 |
| S1 | L (lojistik) | 9.000 | 20 |
| L | D | 3.000 | 18 |
| S2 | L | 7.500 | 15 |
| D | L | 5.500 | 12 |
| M | L | 15.000 | 10 |

**Sonuçlar (döngü iptali ve LP aynı x değerlerini verdi):**

| Tur | Bütçeler (avro) | Kapanan | Harcanan nakit | Çekimler (bütçe + net) |
| --- | --- | --- | --- | --- |
| 1 — nakitsiz | hepsi 0 | 33.000 | 0 | hepsi 0 |
| 2 — kalan borcun %10'u | M 8.500, S1 1.200, S2 450, L 0, D 6.450 (toplam 16.600) | 37.900 | 15.400 | S1 3.100, L 13.500, diğerleri 0; kasaya 16.600 girdi, 16.600 çıktı |
| **Toplam** |  | **70.900 (%36)** | **15.400** |  |

Demo cümlesi: "199.000 avro borç. Önce hiç nakit kullanmadan 33.000 avro kapandı; sonra 15.400 avroyla 37.900 avro daha." Raporun Ek AF'sindeki "18.250 avroyla 72.400" rakamı tek turu sıfırdan hesaplıyordu; demoda iki tur ardı ardına yapıldığı için bu tablodaki rakamlar kullanılır. Gerçek veri referansı slaytta: Sardex verisinde mahsup tek başına net iç borcu yaklaşık %25 azaltıyor.

## İstemci, arayüz ve doğrulama sayfası

Jüri hiçbir cüzdan kurmadan, devnet SOL'u olmadan tüm akışı kendisi tekrarlayabilmeli; arayüz bunun için tasarlanır.

| Ekran | İçerik | Öncelik |
| --- | --- | --- |
| Küme paneli | 5 firma kartı, her biri için tarayıcıda üretilen tek kullanımlık anahtar; "Yeni küme oluştur" düğmesi demo verisini sıfırdan kurar; grafik: şirketler ve faturalar, kapanan kenarlar soluklar (statik grafik Must; animasyonlu sürümü aşağıda Should) | Must |
| Fatura yükleme | UBL XML sürükle-bırak → satıcı, borçlu, PayableAmount, vade gösterilir → create\_invoice. Borçlu ekranı tutarı, vadeyi ve satıcının doğrulanmış adını zincirden okur; satıcının serbest metni ikincil ve işaretli | Must |
| Tur ekranı | open\_round → bütçeler (tüm üyeler için otomatik, 0 dahil) → çöz → tek işlemde kapanış → çekimler; tüm sayılar hesaplardan canlı okunur, sabit yazılmaz; uygunluk geri sayımı zincir saatinden | Must |
| Saldırı paneli | Dört düğme: başkasının payını çek, bütçeyi aş, uygun olmayan faturayı sok, aynı numarayla kaydet. Önce simüle edilir; ekranda Anchor hata adı ve Explorer bağlantısı | Must |
| Bu turu doğrula | Cüzdansız. Tur numarası girilir; Round ve MemberRound hesapları (mr.round ile süzülür) ile RoundSettled ve Claimed olayları devnet'ten okunur; Σnet = 0, her çekim = bütçe + net ≥ 0, her x ≤ olaydaki önceki kalan ve kapanan toplam yeniden hesaplanır; (Should) aynı çözücü tarayıcıda o turun girdisiyle yeniden çalıştırılıp sonuç karşılaştırılır; her satır Explorer'a bağlı | Must |
| Mahsup bildirimi | Üye başına PDF: fatura listesi, x, karşı taraf, işlem imzası, kalan tutarlar; Supabase'de saklanır | Should |
| Telefonla kabul | Android'de Mobile Wallet Adapter ile accept\_invoice (Seeker mobil ödülü için) | Could |

**Eklenen üç özellik (karar: 26 Kasım)**

| Özellik | Öncelik | Kabul ölçütü | Süre |
| --- | --- | --- | --- |
| Likidite sürgüsü | Should | Tur ekranında %0–%50 arası sürgü; her konumda çözücü tarayıcıda çalışır, "kapanan borç / kullanılan nakit" iki büyük sayı olarak görünür; zincire hiçbir şey yazılmaz ve bu ekranda açıkça "simülasyon" diye yazar | \~2 saat |
| Canlı borç grafiği | Should | 5 şirket düğüm, 10 fatura ok; settle\_round onaylandığında kapanan döngüler sırayla vurgulanır, ok kalınlığı kalan tutarla incelir, tamamen kapanan oklar soluklar; sayılar RoundSettled olayından okunur | \~3 saat |
| Peppol "ödendi" yanıtı | Could | Kapanan her fatura için Peppol BIS Invoice Response (durum kodu PD, kısmi mahsupta kalan tutar notta) XML olarak indirilebilir; üye başına bir zip | \~2 saat |

**Sürgü için test vektörleri (demo verisi, tek tur, sıfırdan; bütçe = her üyenin borcunun yüzdesi):**

| Bütçe | Kapanan borç (avro) | Kapanan pay | Kullanılan nakit (avro) |
| --- | --- | --- | --- |
| %0 | 33.000 | %16,6 | 0 |
| %5 | 57.250 | %28,8 | 9.800 |
| %10 | 72.400 | %36,4 | 17.500 |
| %20 | 95.300 | %47,9 | 33.800 |
| %30 | 118.200 | %59,4 | 48.450 |
| %50 | 164.000 | %82,4 | 80.750 |

Bu tablo tek tura aittir; videodaki iki sıralı tur (33.000 + 37.900) gerçek zincir işlemleridir ve ayrı hesaplanır.

**Teknik notlar**

- **Token:** Kum havuzu ve canlı jüri denemesi ekibin kendi 6 ondalıklı test token'ıyla ("tEURC") çalışır, çünkü Circle musluğu 24 saatte bir talep veriyor. Gerçek devnet EURC (HzwqbKZw…EDKtr) ile bir tur kaydedilip videoda gösterilir; program ikisini de token\_interface ile destekler.
- **Kasa ATA'sı:** sahibi Round PDA'sı olduğu için istemcide allowOwnerOffCurve = true gerekir; unutulursa ATA türetimi hata verir.
- **RPC:** Herkese açık devnet uç noktası IP başına 10 saniyede 100 istek sınırı koyuyor; özel bir devnet RPC + yedek kullanılır, arayüz yoklamayı seyrek tutar.
- **İşlem biçimi:** v0 işlemler; settle\_round tur başına en fazla 6 fatura ve 5 üye hesabı taşır; v1'e ihtiyaç yok.
- **İmzalar:** Demo anahtarları tarayıcıda; jüri cüzdan kurmaz. Tüm işlem ücretlerini ve kiraları sunucudaki relayer anahtarı öder; tarayıcı anahtarları yalnızca imzalar, SOL tutmaz. Çözücü ve operatör anahtarları da sunucu taraflı (yalnızca devnet). Kum havuzu kümelerinde uygunluk ve fon pencereleri 15–30 saniye; geri sayım zincir saatinden.
- **Supabase:** UBL dosyaları ve bildirim PDF'leri burada (çözüm artık zincirdeki olaylardan okunuyor); sponsor ödülüne yalnızca bu gerçek kullanım varsa başvurulur.

## Demo akışı ve video senaryosu

Video 2:55'te biter; her sahne gerçek ürünü gösterir ve canlı hesaplardan okunan sayılar kullanır. Uygunluk beklemesi kamerada beklenmez; faturalar önceden hazırlanır, geri sayım gösterilir.

1. **0:00–0:15 — Kanca.** "Üç şirketin birbirine 260 avro borcu var. Kapanmak için 20 avro yeter. Bugün 260'ın hepsi banka havalesiyle, geç ödeniyor." Ekranda üç kutulu borç grafiği.
2. **0:15–0:35 — Sorun ve pazar.** Belçika'da 1 Ocak 2026'dan beri yurtiçi B2B faturalarda yapılandırılmış e-fatura zorunlu ve varsayılan kanal Peppol; Ağustos 2026'da şirketlerin yaklaşık %89'u Peppol'de; tedarikçilerin %84'ü geç ödeme yaşıyor. Faturalar artık dijital ve tek biçimde: mahsup için gereken veri hazır.
3. **0:35–1:15 — Ürün, nakitsiz tur.** Beş firmalık küme; bir UBL faturası yüklenir, borçlu zincirden okunan tutarı görüp onaylar. Tur 1: bütçeler sıfır; grafikte döngüler sırayla yanar, 33.000 avro kapanır, tek kuruş hareket etmez.
4. **1:15–1:40 — Bütçeli tur, önce saldırılar.** Üyeler kalan borcun %10'u kadar yatırır (toplam 16.600 avro). Saldırı panelinden kötü niyetli çözücü olarak önce bütçeyi aşan kapanış denenir → BudgetDeficit; sonra uygunluk süresi dolmamış sahte fatura içeren kapanış → NotYetEligible. Reddedilen işlemler hiçbir şeyi değiştirmez; Explorer'da görünür.
5. **1:40–2:25 — Dürüst kapanış ve sürgü.** Dürüst çözüm tek işlemde kapanır: 15.400 avroyla 37.900 avro daha; ekranda 199.000 → 128.100 kalan. Biri L'nin 13.500'ünü kendi cüzdanına çekmeye çalışır → WrongPayoutAccount; ardından S1 ve L kendi paylarını çeker. Son olarak likidite sürgüsü %0'dan %30'a çekilir: "nakit arttıkça kapanan borç böyle büyür" (simülasyon).
6. **2:25–2:45 — Doğrulama.** Cüzdansız sayfada tur numarası girilir; Σnet = 0, her çekim ve her x ≤ önceki kalan yeşil; tarayıcıda yeniden çalışan çözücü aynı sonucu veriyor. "Bunu kimseye güvenmeden siz de yapabilirsiniz."
7. **2:45–2:55 — Kapanış.** "Mahsup matematiği kanıtlanmış; biz onu zorunlu e-faturaya bağlayıp Solana'da herkesin denetleyebileceği hale getirdik. Önce Belçika, sonra ViDA ile AB."

**İkinci aşama (canlı doğrulama) için:** README'nin en üstünde kum havuzu bağlantısı, "Yeni küme oluştur → Tur 1 → Tur 2 → Saldırı paneli → Doğrula" adımları, program kimliği ve teslim anındaki commit etiketi. Teslimden sonra program yeniden deploy edilmez.

**Yedek plan:** Devnet ya da RPC çökerse kayıtlı video + yerel validator üzerinde aynı akış (README'de tek komutla).

## Plan, roller ve karar kapıları

Cuma akşamı çekirdek üç test geçip devnet'te nakitsiz tur kapanmalı; kapı geçilemezse proje değiştirilmez, kapsam kısılır. FREN'e cumartesi geçmek artık gerçekçi değil (Ek AJ: iki kritik açık ve işlem boyutu sorunu). Roller: **A** program ve testler (algoritmayı bilen kişi değilse), **B** çözücü + ayrıştırıcı + doğrulama sayfası (algoritmayı bilen kişi), **C** arayüz, README, sunum ve video. İki kişilik ekipte C'nin işi A ve B'ye bölünür.

**Perşembe (bugün, Solana kodu yok)**

- [ ] Organizatörlere Telegram'dan sor: Monad prototipindeki algoritma beyanla kullanılabilir mi; ekipteki herkes üniversite öğrencisi olmalı mı; teslim saati tam olarak kaç.
- [ ] Colosseum Arena'da "netting", "clearing", "invoice", "set-off" araması (10 dakika).
- [ ] Devnet EURC mint'inin sahibi olan token programını Explorer'da kontrol et; her demo cüzdanı için Circle musluğundan EURC iste.
- [ ] 10 demo faturasını Peppol BIS 3 UBL XML olarak hazırla (kurgusal olduğu yazılı); bir Peppol doğrulayıcısından geçir.
- [ ] Araçlar: Anchor ve Solana CLI sürümlerini sabitle, özel devnet RPC anahtarı, Supabase projesi, boş repo + LICENSE.
- [ ] B: prototipin döngü algoritmasını oku, kasa düğümlü graf için TypeScript yapısını kağıt üzerinde çıkar.
- [ ] 3–5 Belçikalı muhasebeci, KOBİ ya da VOKA/UNIZO temsilcisine tek soruluk mesaj.

**Cuma**

- [ ] A: talimat 1–10 (relayer payer dahil) + testler 1, 3, 5 (yerel validator).
- [ ] B: çözücü (kasa düğümlü grafta negatif döngü iptali, tek hedef, tam sayı kuruş) + demo verisinde 33.000 / 37.900 sonucunu veren test + LP kıyas testi; UBL ayrıştırıcı.
- [ ] C: arayüz iskeleti, tarayıcı anahtarları, demo verisi kurulumu; ilk devnet deploy öğleden önce.
- [ ] **Kapı (22:00):** testler 1, 3, 5 geçiyor ve devnet'te Tur 1 33.000 avroyu kapatıyor. Geçmezse Should/Could özelliklerin hepsi iptal, cumartesi yalnızca çekirdek.

**Cumartesi**

- [ ] A: kalan saldırı testleri, checked aritmetik ve kısıt gözden geçirmesi, IDL'i zincire yükle; (Should) reduce\_invoice ve set\_ops\_key.
- [ ] B: sürgü için çözücünün tarayıcı paketi ve yukarıdaki test vektörleri; doğrulama sayfası; gerçek devnet EURC ile bir tur; (Could) Peppol "ödendi" yanıtı ve bildirim PDF'i, yalnızca 21:00 kapısı geçildiyse.
- [ ] C: canlı borç grafiği ve likidite sürgüsü (sabah, ilk iş), saldırı paneli, slaytlar, video taslağı.
- [ ] **Kapı (21:00):** devnet'te uçtan uca akış kesintisiz; video taslağı kaydedildi.

**Pazar**

- [ ] Program dondurulur: son deploy, commit etiketi, solana-verify özeti README'ye.
- [ ] README son hali (Repo bölümü), video 2:55'in altında.
- [ ] Teslim, son saatten en az 3 saat önce. Başvuru formunda: repo, video, program kimliği, kum havuzu bağlantısı; ödüller — Best App, varsa yerel kategori; Supabase yalnızca bildirim PDF'i gerçekten yapıldıysa; Best Mobile yalnızca telefonla kabul yapıldıysa.

## Repo ve README kontrol listesi

Jüri ikinci aşamada kodu açıp inceliyor; bu liste, jürinin ilk iki dakikada baktığı şeyleri kapsar.

**README (bu sırayla)**

- [ ] Tek cümle + video bağlantısı + kum havuzu bağlantısı
- [ ] Program kimliği (Explorer bağlantısıyla), teslim commit etiketi, solana-verify özeti ve yerel derleme özeti
- [ ] Üç komutla yeniden üretim (kurulum, test, yerel demo)
- [ ] Talimat tablosu (imzacılar, hesaplar) ve durum diyagramı
- [ ] Saldırı → test dosyası → hata kodu tablosu
- [ ] Güven modeli ve Sınırlamalar (operatör güvenilir, gizlilik yok, hukuki sönüm için sözleşme gerekir, güncelleme yetkisi ekipte)
- [ ] Önceki çalışma: Monad prototipi deposu, commit ve tarih, ne taşındı (döngü algoritması fikri), ne yeni (program, çözücünün TypeScript sürümü, kasa düğümü, ayrıştırıcı, arayüz); kavram kaynakları Fleischman–Dini, Cycles
- [ ] İlgili çalışmalar: AJPES, Cycles / Cycles Pay, NetWrap

**Kod**

- [ ] Anahtar çifti dosyaları commit edilmemiş (id.json, target/deploy/\*-keypair.json); .gitignore
- [ ] rust-toolchain.toml, Anchor ve Solana sürümleri, kilit dosyaları sabit
- [ ] Programda unwrap yok, tüm aritmetik checked, release profilinde overflow-checks = true
- [ ] İskelet artıkları (varsayılan initialize, "hello" testleri) silinmiş
- [ ] IDL zincire yüklenmiş (Explorer talimatları çözebilsin); RoundSettled ve Claimed olayları tanımlı
- [ ] CI: derleme + program testleri + çözücü özellik testleri tek komutla
- [ ] Demo UBL dosyaları Peppol doğrulayıcısından geçmiş, kurgusal olduğu yazılı
- [ ] Önceki kod başlangıçtan sonra tek, etiketli bir commit ile eklenmiş (fark hackathon işini göstersin)

## Sunum ve jüri soruları

Rakibi saklamak yerine kanıt olarak kullanın: pazarın gerçek olduğunu Slovenya'nın 1991'den beri işleyen sistemi ve Cycles'ın aldığı yatırım gösteriyor; Solana'da bu katman yok.

**Tek cümlelik fark:** Unknot, borçlunun onayladığı Peppol faturalarını herkesin denetleyebildiği bir Solana programına çevirir; mahsubun doğruluğunu bir operatöre ya da donanıma güvenmeden yalnızca zincir denetler.

| Jüri sorusu | Cevap |
| --- | --- |
| Cycles 8,7 milyon dolar topladı, neden siz? | Cycles doğruluğu TEE ve sıfır bilgi ispatlarıyla sağlıyor ve Solana'da değil; Arc'ın Temmuz 2026 blogu Cycles Pay'in Arc zincirinde USDC ile çalıştığını yazıyor. Unknot Solana-yerli, avro (EURC), Peppol faturası etrafında ve donanıma güvenmeden denetlenebilir. Rakip platform değil, dar bir giriş noktası. |
| Neden veritabanı değil? | Parayı tutan ya da mahsubu değiştirebilen ortak bir operatör yok (operatör yalnızca üye kabul eder); her üye turu kendisi doğrular, operatör turu değiştiremez; bütçeli turda nakit ve borç sönümü aynı atomik kapanışta. Tek bir ülke içinde merkezi bir kayıt da iş görür; bunu kabul edin. |
| KOBİ'ler EURC tutmuyor. | İlk aşama nakitsiz: kimse token tutmaz, para hareket etmez. EURC isteğe bağlı. |
| Hukuken geçerli mi? | Tek hukuka bağlı çok taraflı mahsup sözleşmesi gerekir; Belçika'da 2004 tarihli kanunun 14. maddesi aday kalkan, avukat görüşü gerekir. Prototip hukuki kesinlik iddia etmez. |
| Lisans? | Nakitsiz aşamada para tutulmaz; bütçeli aşama üretimde lisanslı bir ödeme kuruluşu ortağıyla. |
| Sahte fatura? | Borçlu kabulü + uygunluk gecikmesi + yönetici vetosu; canlı gösterilir. |
| Gizlilik? | Yok ve iddia edilmiyor; graf ve tutarlar görünür. Kapalı kümede üyeler zaten birbirleriyle ticaret yapıyor; şifreli tutarlar yol haritasında. |
| Gerçek kümelerde az döngü var. | Bu yüzden bütçe var. Yayımlanmış çalışmalarda yalnızca döngü temizliği borcun yaklaşık %10–21'ini, zincirleri de kapatan yöntem %48–54'ünü kapatıyor. |
| Çözümün en iyi olduğu nasıl bilinir? | Zincir en iyiyi değil geçerliliği denetler. Çözücü deterministik ve açık; demo verisinde LP ile aynı sonucu verdi. Geçerli çözümler arasında hangi alacaklının nakit alacağını çözücü seçer; bu yüzden hedef sabit ve doğrulama sayfası sonucu yeniden üretir. |
| Ölçek? | Hackathon sürümünde tur başına 6 fatura tek işlemde kapanır; daha büyük turlar için çok partili sürüm tasarlandı ve modelde sınandı (README'de ölçekleme yolu). |

**Kullanılmayacak ifadeler:** "ilk", "rakipsiz", "gizli", "takma adlı", "kanıtlanabilir en iyi", "Peppol entegre/sertifikalı" (doğrusu: "Peppol BIS 3 UBL uyumlu"), "hukuken kesin mahsup", MiCA uyumu, "Cycles yalnızca kurumsal", kaynağı olmayan tasarruf rakamı. Sentetik simülasyon rakamları "simülasyon" diye anılır.

**Slayt akışı (5 slayt, canlı sunum ya da videodaki ara ekranlar için):**

1. **Sorun:** 260 avro borç, 20 avroyla kapanır; Belçika'da tedarikçilerin %84'ü geç ödeme yaşıyor.
2. **Neden şimdi:** Belçika'da e-fatura zorunlu, şirketlerin yaklaşık %89'u Peppol'de; mahsup verisi ilk kez hazır.
3. **Nasıl çalışır:** kabul → bütçe → tek işlemli kapanış → çekim; durum diyagramı ve "alıcı alanı yok" fikri.
4. **Neden Solana ve rakipler:** herkes denetler, kimse parayı yönlendiremez; Slovenya (devlet), Cycles (TEE, Solana'da değil), Unknot (Peppol + Solana).
5. **Yol haritası ve sınırlar:** önce Belçika kümesi, sonra ViDA ile AB; çerçeve sözleşme, lisanslı ödeme ortağı, şifreli tutarlar.

## Sınama, bağımsız denetim ve açık riskler

Şartname iki model ve bir bağımsız denetimden geçti; kalan riskler kodla değil, kurallar, devnet ve ekip kapasitesiyle ilgili.

**Sınama**

- **Tek işlemli kapanış modeli:** iki küme, 12 saldırı türü (hesap ikamesi dahil); tüm kurallar açıkken 400 denemede 4.795 tur kapandı, ihlal yok. Kurallar tek tek kapatıldığında bulunan ihlaller saldırı matrisinin son sütununda.
- **Çözücü:** kasa düğümlü grafta negatif döngü iptali, iki demo turunda da LP (HiGHS) ile birebir aynı x değerlerini verdi: 33.000 ve 37.900 avro, 15.400 avro nakit.
- **Çok partili sürüm (ölçekleme yolu):** önceki modelde 1.233 tur, ihlal yok; aynı faturanın iki tura girmesi ve sahte tur hesabıyla sonuçlandırma gibi açıkların gerekli kontrollerle kapandığı gösterildi.
- **Modelin sınırları:** imzacı rolleri (admin / ops / operatör), mint ve ATA ikamesi, i128 → u64 dönüşümü ve hesap serileştirmesi modelde yok; bunlar Anchor testlerinde (LiteSVM ya da bankrun) sınanır.

**Bağımsız denetimin bulguları ve durumu**

| Bulgu | Durum |
| --- | --- |
| Kritik: fatura, tur ve üye-tur hesaplarında küme/tur geri bağlantısı yok (başka kümede sahte tur ile çift tahsil) | Düzeltildi: Invoice.cluster, Round.cluster, MemberRound.round |
| Kritik: remaining\_accounts Anchor tarafından doğrulanmıyor | Düzeltildi: sahip, discriminator, küme, tur, yazılabilirlik tek tek kontrol |
| Yüksek: jüri cüzdanlarında SOL yok | Düzeltildi: relayer ödeyici |
| Yüksek: nakitsiz tur yine token hesabı istiyor | Düzeltildi: tutar 0 ise transfer ve ATA yok |
| Yüksek: bütçe aşımı saldırısı demo turunu kilitliyor | Çözüldü: tek işlemli kapanış, reddedilen işlem hiçbir şeyi değiştirmez |
| Yüksek: kasa ATA'si önceden oluşturularak tur kilitlenebilir | Düzeltildi: idempotent oluşturma + sahip/mint kontrolü |
| Yüksek: doğrulama sayfası zincirden okunamaz | Düzeltildi: RoundSettled / Claimed olayları, mr.round filtresi |
| Yüksek: demo rakamları başka çözücüden; yuvarlama riski | Düzeltildi: tek tam sayılı hedef, ekibin algoritmasıyla aynı sonuç doğrulandı |
| Yüksek: "çözücü alıcı seçemez" ifadesi yanlış | Düzeltildi: aktör tablosu ve jüri cevabı |
| Orta: pencere sınırları, artırma, katılmayan üyeler, Token-2022 listesi, işlem anahtarı dönüşü, hata sırası, kum havuzu süreleri | Düzeltildi (talimat tablosu, arayüz notları) |
| Orta: fatura numarası normalizasyonu istemcide | Sınırlama olarak yazıldı; savunma borçlu onayı |
| Sunum: Cycles zincir iddiası, "ortak operatör yok", kaynaksız yüzdeler | Düzeltildi; kaynaklar aşağıda |

**Açık riskler**

1. **Kurallar:** Monad prototipinin beyanla kullanımı ve öğrenci uygunluğu doğrulanmadı → bugün Telegram'dan sorulacak.
2. **Devnet EURC:** mint'in token programı ve musluk sınırı → bugün kontrol; yedek test token.
3. **Devnet/RPC kesintisi:** özel RPC, kayıtlı video, yerel validator yedeği.
4. **Talep kanıtı yok:** tek bir muhasebeci ya da KOBİ görüşü kurucu uyumunu en çok artıracak şey.
5. **Ekip kapasitesi:** 10 talimat + çözücü + arayüz + doğrulama sayfası sıkı; cuma 22:00 kapısında Should/Could özellikler kesilir.
6. **Hukuk, lisans, gizlilik ve Cycles Pay:** üründe çözülmez; sunumda dürüstçe sınırlama olarak anlatılır.

**Kaynaklar**

- Belçika e-fatura zorunluluğu: [Deloitte Belçika](https://www.deloitte.com/be/en/services/tax/blogs/tax-legal-pulse/belgium-peppol-mandate-what-changes-for-smes.html)
- Peppol kapsamı (%89): [VRT, Ağustos 2026](https://www.vrt.be/vrtnws/en/2026/08/03/9-out-of-10-businesses-connect-to-peppol-invoice-network/)
- Geç ödeme (%84, %28): [Atradius 2026 Belçika](https://atradius.de/newsroom/reports/b2b-payment-practices-trends-in-belgium-2026)
- Slovenya mahsup verisi: [AJPES 2025 raporları](https://www.ajpes.si/Doc/Bonitete/Pobot/Pobot-obvezni-Porocila_2025.pdf)
- Sardex verisi (%25 / %50): [Fleischman, Dini, Littera 2020](https://www.mdpi.com/1911-8074/13/12/295)
- Cycles: [whitepaper](https://arxiv.org/abs/2507.22309), [yatırım haberi](https://www.theblock.co/news/deals/2026-05-21-cosmos-co-founders-new-multilateral-clearing-startup-cycles-raises-6-4-million-402176), [Arc blogu](https://community.arc.io/home/blogs/arc-cycles-multilateral-clearing-and-settlement-on-arc-2026-07-17)
- Zincirleri de kapatan takas (%48–54): [arXiv 2606.26126](https://arxiv.org/abs/2606.26126), [arXiv 2608.23060](https://arxiv.org/abs/2608.23060)
- NetWrap: [Aronoff 2026](https://danielaronoff.github.io/assets/cv/linked/NetWrap_Paper.pdf)
- EURC adresi: [Circle](https://developers.circle.com/stablecoins/eurc-contract-addresses.md); musluk sınırı: [Circle Faucet](https://developers.circle.com/w3s/docs/developer-console-faucet)
- Devnet RPC sınırı: [Solana kümeleri](https://solana.com/docs/references/clusters.md)
