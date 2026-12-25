Türkçe | [English](README.en.md)

# FARABİ — Bilgiyle Geleceğe

**Sürüm:** `v2.3.0` · **Lisans:** [GNU AGPL v3](LICENSE)

**FARABİ**, yerel okul ağlarında (**Pardus 23 / Debian 12**, 3–4 GB RAM ve HDD donanımlı kütüphane istemcileri dâhil) çevrimdışı öncelikli çalışmak üzere geliştirilmiş, çok kiracılı bir **Okul Kütüphanesi Yönetim ve Öğrenci Okuma Platformu**dur. İlk pilot kurulumu **Farabi Anadolu Lisesi (Düzce)** için hazırlanmıştır; tek bir merkezi Linux sunucusuna veya okul içi sunucuya ek mikroservis bağımlılığı olmadan kurulabilir.

![FARABİ Dolaşım Masası — Kağıt + Kiremit varsayılan arayüzü](docs/assets/circulation-desk.png)

> Aşağıdaki tüm ekran görüntüleri gerçek öğrenci verisi içermez; yalnızca sentetik demo verileriyle (`SYN-*`, kamu malı eserler) [`pnpm run screenshots:readme`](scripts/capture-readme-screenshots.ts) komutuyla yeniden üretilir.

## Temel Mimari ve Tasarım İlkeleri

### 64 MB VRAM ve Çevrimdışı Öncelikli Arayüz
- **Harici bağımlılık yok:** Arayüzde dış CDN, harici yazı tipi, `backdrop-filter` veya sürekli `@keyframes` animasyonu kullanılmaz.
- **3 Yüzey × 8 Vurgu Tema Motoru:** `Kağıt` (varsayılan, `#f7f3eb`), `Gece` (`#15171c`) ve `AMOLED` (`#000000`) yüzeylerinin tamamı 8 vurgu rengiyle (varsayılan `Kiremit`, `#a34323`) 24/24 WCAG AA (≥ 4.5:1) kontrast sağlar; barkod alanlarında beyaz sessiz bölge koruması korunur.
- **Düşük bellek bütçesi:** Okul yerel ağı Docker yığını (PostgreSQL 16 + Fastify API + Nginx) toplam `~1,15 GB` RAM sınırıyla çalışır; sayfa yanıtları kapak görsellerini ayrı önbellekli uç noktadan yükler.

### Sıfır Kişisel Verili Teneffüs Raf Bulucu (Kiosk)
- Oturum açmadan (`/?kiosk=<OKUL_KODU>&shelf=<RAF>`) teneffüs bilgisayarı veya raf QR kodu üzerinden çalışır; okul yöneticisi dilediğinde tek anahtarla kapatabilir.
- Kayıp, hasarlı, onarımda, ayıklanmış, rezerve ve ödünç verilemeyen nüshalar gizlenir; seçili raf **“Bu Rafta Mevcut”** ve **“Ödünçte”** olarak iki bölümde gösterilir.
- Ödünçteki kitaplarda yalnızca tahmini dönüş tarihi (`GG.AA.YYYY`) gösterilir; ödünç alan kişi, öğrenci numarası veya bağış notu API yanıtına eklenmez. Kiosk açıldığında tarayıcıdaki mevcut personel/öğrenci oturumu sunucu onayıyla kapatılır.

### Gerçek Okul Kütüphanesi İş Akışları
- **`Materyal != Nüsha` ayrımı:** Bibliyografik kayıtlar ile fiziksel demirbaş nüshaları ayrı tutulur; ödünç, iade, raf atama ve hasar kayıtları her zaman nüsha (`copy_id`) üzerinden işlenir.
- **Barkod ve dolaşım masası:** USB HID klavye-barkod okuyucularla 2 okutmalı ödünç verme, 1 okutmalı iade, süre uzatma, FIFO rezervasyon kuyruğu, kayıp ödünç kapatma/bulundu işlemi, öğretmen hesapları ve ayrı öğretmen ödünç limiti (`maxTeacherLoans`). İsteğe bağlı yerel ağ HTTPS (`--with-tls`) ile çevrimdışı kamera tarama (Code 128, EAN-13/EAN-8).
- **Fiziksel raf düzeni ve çevrimdışı etiketler:** `Birimler` ekranında `A1`–`D4` toplu raf dizisi oluşturma, toplu aktif/pasif/taşıma/silme ve saf TypeScript ISO/IEC 18004 vektör QR raf etiketi (A4 3×5 PDF). Ayrıca dahili `DejaVuSans` Türkçe yazı tipleriyle A4 Code 128 kitap etiketi ve sınıf/şube filtreli A4 2×4 öğrenci kartı PDF üretimi.
- **MEB Excel aktarımı ve raporlar:** MEB 6 sütunlu `.xlsx` önizleme/onaylı içe-dışa aktarım (formül enjeksiyon korumalı), 4 sütunlu KVKK izin listeli toplu öğrenci aktarımı, gecikenler ve dönem sonu ilişik kesme `.xlsx` dışa aktarımı, `Ayın Okurları` A4 ödül belgesi.
- **Öğrenci okuma platformu ve kapaklar:** `Okuma Alanım`, `Kitaplığım`, özel günlük/alıntı notları, yıllık okuma hedefi, çevrimdışı Dewey/yazar önerileri, doğrulanmış ISBN-13 araması ile evden kitap ekleme ve sunucu tarafında duraklatılabilir/devam ettirilebilir eksik kapak tamamlama (Open Library / isteğe bağlı Google Books).

### KVKK ve Güvenlik İlkeleri
- Hiçbir veritabanı tablosunda, formda, kullanıcı adında veya günlükte **T.C. Kimlik No** istenmez, saklanmaz veya kaydedilmez.
- Dijital öğrenci kartları yalnızca iptal edilebilir kriptografik belirteç (`frb_card_`) kodlar; kart yenileme veya öğrenci pasifleştirmede eski belirteçler ve oturumlar atomik olarak iptal edilir.
- Geçmiş kaydı bulunan öğrenci ve nüshalar fiziksel olarak silinmez (`is_active = false` / `deleted_at`).
- Okul bazlı sıkı `school_id` izolasyonu (PostgreSQL kısıtları dâhil), Argon2id parola özetleme, dönen `HttpOnly` yenileme çerezleri, katı Content-Security-Policy ve kişisel veri içermeyen uygulama/sunucu günlükleri.
- Arkadaş okuma akışı okul ve öğrenci düzeyinde varsayılan olarak kapalıdır; yalnızca isteğe bağlı kilometre taşı paylaşımı sunar (yorum ve mesajlaşma yoktur).

## Ekran Görüntüleri

### Teneffüs Raf Bulucu (Kiosk)
Oturumsuz kiosk ekranı seçili raftaki nüshaları **Bu Rafta Mevcut** ve **Ödünçte** başlıklarıyla ayırır; ödünçteki nüshalarda yalnızca tahmini dönüş tarihini gösterir.

![FARABİ Teneffüs Raf Bulucu — Bu Rafta Mevcut ve Ödünçte görünümü](docs/assets/kiosk-shelf-locator.png)

### Öğrenci Okuma Alanı ve Dijital Kütüphane Kartı
Öğrenciler okuma ilerlemelerini, yıllık hedeflerini ve kişisel kitaplıklarını takip eder; mobil cihazlarda çevrimdışı Code 128B SVG barkodlu dijital kartlarını okutma modunda kullanır.

| Okuma Alanım (Masaüstü — `1366×768`) | Dijital Kartım (Mobil — `390×844`) |
| --- | --- |
| ![FARABİ Öğrenci Okuma Alanı](docs/assets/student-reading-home.png) | <img src="docs/assets/student-card-mobile.png" alt="FARABİ Dijital Kütüphane Kartı (Mobil)" width="260" /> |

### Toplu Raf Düzeni (`A1`–`B4`) ve Çevrimdışı QR Etiketler
Kütüphane birimleri altında satır/sütun aralığıyla toplu raf dizisi oluşturulabilir, raflar topluca yönetilebilir ve A4 vektör QR raf etiketleri tek tıkla üretilebilir.

![FARABİ Toplu Raf Düzeni ve QR Etiketler](docs/assets/shelves-and-qr.png)

### Tema Motoru (`Kağıt` / `Gece` / `AMOLED`)
Üç yüzeyin tamamı aynı katalog görünümünde WCAG AA kontrast kurallarını korur ve tarayıcıda boyama öncesi senkronize edilir.

![FARABİ Tema Motoru — Kağıt, Gece ve AMOLED karşılaştırması](docs/assets/theme-engine.png)

## Hızlı Kurulum ve Geliştirme

### Okul Yerel Ağı Sunucusu (Pardus 23 / Debian 12)
Düşük RAM tüketimli Docker Compose yığınını (`Nginx :8080`, dahili `PostgreSQL 16` ve `Fastify API`) tek komutla kurmak için:

```bash
bash scripts/ops/setup-pardus.sh
```

Ön koşullar, ilk okul yöneticisinin oluşturulması (`create-school-admin`), güvenlik duvarı kuralları, 14 günlük dönen `pg_dump` / `restore-db.sh` yedekleme-geri yükleme akışı ve isteğe bağlı yerel ağ HTTPS/TLS (`--with-tls`) kurulumu için [docs/lan-deployment.md](docs/lan-deployment.md) belgesine bakın.

### Yerel Geliştirme Ortamı
Gereksinimler: Node.js `>= 22`, `pnpm >= 9.15.0` ve Docker Compose (veya yerel PostgreSQL 16).

```bash
pnpm install --frozen-lockfile
pnpm db:up
pnpm run skills:check
pnpm lint && pnpm typecheck
pnpm --filter @farabi/shared test
pnpm --filter @farabi/web build
```

API ve web geliştirme sunucularını ayrı uçbirimlerde başlatın:

```bash
pnpm dev:api
pnpm dev:web
```

### README Ekran Görüntülerini Yeniden Üretme
`docs/assets/` altındaki tüm ekran görüntüleri ve `1280×640` GitHub sosyal önizleme görseli (`docs/assets/social-preview.png`) sentetik verilerle tek komutla yeniden üretilebilir:

```bash
pnpm db:up
pnpm run screenshots:readme
```

## Teknoloji Yığını ve Depo Yapısı

Harici mikroservis, Redis veya Kafka gerektirmeyen modüler monolit yapı:

| Paket / Dizin | Sorumluluk |
| --- | --- |
| `apps/farabi-api` | Fastify 5, TypeScript, Drizzle ORM, PostgreSQL 16, Zod, çevrimdışı PDF/Excel üretimi (`pdf-lib`, `bwip-js`, `read-excel-file`, `write-excel-file`) |
| `apps/farabi-web` | React 19, Vite 8, Tailwind CSS 4, çevrimdışı Code 128B / ISO 18004 QR istemci/sunucu desteği ve `@zxing/library` kamera tarama yedeği |
| `packages/farabi-shared` | Paylaşılan alan sabitleri, Zod şemaları, barkod ve ISBN ayrıştırıcıları |
| `database/` | Sıralı PostgreSQL 16 SQL geçişleri (`0000`–`0013`) ve sentetik pilot başlangıç verisi |
| `scripts/ops/` | Pardus kurulum, geçiş, 14 günlük yedekleme, geri yükleme, LAN TLS ve duman testi betikleri |

## Belgeler ve Lisans

- [Sürüm Notları (`v2.3.0`)](CHANGELOG.md)
- [Okul Yerel Ağı Kurulum ve Yedekleme Kılavuzu (Pardus 23 / Debian 12)](docs/lan-deployment.md)
- [Mühendislik ve Ajan Anayasası](AGENTS.md)
- [Lisans — GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)
