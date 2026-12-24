# FARABİ — School LAN Deployment Guide (Docker & Pardus 23)

This guide covers deploying the FARABİ School Library Management & Student Platform on an on-premise **Pardus 23 / Debian 12** server (including legacy hardware such as Core 2 Duo CPUs, 3–4 GB RAM, and HDD storage) using Docker Compose and Nginx.

## Architecture & Memory Budget

All services run inside a single isolated Docker bridge network (`farabi_internal`). Only the Nginx web proxy port (`${FARABI_PORT:-8080}`) is published to the school LAN; **PostgreSQL port `5432` and the API port `3000` are never exposed directly**.

| Service | Base Image | Memory Limit | Notes |
| --- | --- | --- | --- |
| `postgres` | `postgres:16-alpine` | `512m` | Low-RAM tuning (`shared_buffers=128MB`, `effective_cache_size=256MB`, `work_mem=4MB`, `maintenance_work_mem=32MB`, `max_connections=40`), persistent volume `farabi_pgdata` |
| `farabi-api` | `node:22-alpine` | `512m` | Runs as non-root `node` user, `NODE_OPTIONS=--max-old-space-size=384`, bundles offline Turkish `DejaVuSans` fonts for PDF labels & cards |
| `farabi-web` | `nginx:1.27-alpine` | `128m` | Serves static Vite bundle with gzip & immutable caching, reverse-proxies `/api/` with `client_max_body_size 10m` for MEB Excel uploads |

**Total hard cap:** `~1.15 GB` RAM (well within a 3–4 GB school PC).

## 1. Prerequisites (Pardus 23 / Debian 12)

Install Docker Engine, Docker Compose v2, and OpenSSL:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl openssl
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg | sudo tee /etc/apt/keyrings/docker.asc > /dev/null
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Log out and log back in so the `docker` group takes effect.

## 2. One-Command Installation

From the repository root:

```bash
bash scripts/ops/setup-pardus.sh
```

What this script does:
1. Checks that `docker`, `docker compose`, and `openssl` are installed.
2. Creates `.env.lan` (`chmod 600`) from `.env.lan.example` with cryptographically random `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, and `JWT_REFRESH_SECRET` if it does not already exist (never overwrites an existing `.env.lan`).
3. Builds the images with `docker-compose.lan.yml` and starts `postgres`.
4. Applies the pending SQL migrations from `database/migrations/` in one transaction, then starts `farabi-api` and `farabi-web`.
5. Waits until the services answer and prints the school LAN URL (`http://<LAN_IP>:8080`). If they do not answer, it stops with an error.

> For pilot testing only, pass `--with-demo-seed` to load synthetic test accounts and books. Never use `--with-demo-seed` in a live school database.

### Create the School and Its First Administrator

A fresh installation has no school and no user accounts. Once `setup-pardus.sh` has finished, run this **once** from the repository root:

```bash
docker compose -f docker-compose.lan.yml --env-file .env.lan exec farabi-api ./node_modules/.bin/tsx src/cli/create-school-admin.ts
```

The command runs inside the production container and asks, in Turkish, for:
- the school code (e.g. `DZC-ORNEK-AL`), school name, city and district,
- the administrator's username, full name and password (typed twice, never displayed).

Then sign in at `http://<LAN_IP>:8080` with that username and password. Next, open **Birimler** and add the first library unit (e.g. `Ana Kütüphane`) before adding books.

The command refuses to run if the database already contains any school administrator, including a deactivated one or the demo accounts from `--with-demo-seed`. If a prompt or check fails, nothing is saved and you can run it again.

### Upgrading to a New Version

Update the project folder and run the same command again:

```bash
bash scripts/ops/setup-pardus.sh
```

When the new version changes the database, the script:
1. builds the new images while the old version keeps running,
2. stops `farabi-api`, so nobody can borrow or return books for a moment,
3. takes a backup named `farabi-db-…-yukseltme-oncesi.dump`, and does not go on without it,
4. applies all new migrations in one transaction, then starts the new version.

If a step up to and including the migrations fails, the database stays exactly as it was and the old version is started again.

Do not upgrade with `docker compose up -d --build` alone: it does not migrate the database. The new API refuses to start on an older schema and logs `The database schema is older than this version`. Run the script above to fix it.

#### "Okullar arası raf bağlantısı bulundu"

One migration stops with this message when a copy is linked to another school's shelf, or a shelf to another school's unit. The application never creates such links, so they can only come from manual changes to the database. List them, correct each one, then run the setup script again:

```sql
SELECT c.id, c.asset_number FROM copies c JOIN shelf_locations s ON s.id = c.shelf_location_id WHERE s.school_id <> c.school_id;
SELECT s.id, s.code FROM shelf_locations s JOIN library_units u ON u.id = s.library_unit_id WHERE u.school_id <> s.school_id;
```

## 3. Firewall Configuration (LAN Access Only)

Allow port `8080/tcp` on the school LAN firewall (`ufw`):

```bash
sudo ufw allow from 192.168.0.0/16 to any port 8080 proto tcp
sudo ufw allow from 10.0.0.0/8 to any port 8080 proto tcp
sudo ufw reload
```

Do **not** open port `5432` or port `3000`.

## 4. Safe LAN HTTP Cookie Note

On an isolated, plain-HTTP school LAN, `.env.lan` sets:

```env
TRUST_PROXY=true
COOKIE_SECURE=false
```

This allows the browser to store the `HttpOnly; SameSite=Lax` refresh cookie (`farabi_refresh_token`) over `http://<LAN_IP>:8080`. The built-in HTTPS profile (section 8) switches `COOKIE_SECURE=true` by itself. If you place another HTTPS reverse proxy (e.g., Caddy or Cloudflare Tunnel) in front of FARABİ, change it in `.env.lan` yourself and recreate the `farabi-api` container.

`TRUST_PROXY=true` trusts only the bundled nginx container, which replaces any `X-Forwarded-For` header sent by the client. If you add another proxy in front of FARABİ, nginx sees that proxy as the only client, so the whole school shares one login rate limit. Restore the real address in nginx first with `set_real_ip_from <proxy IP>` and `real_ip_header X-Forwarded-For`.

### Content-Security-Policy

nginx sends the policy in `docker/nginx/security-headers.conf` with every page. It allows FARABİ's own files only, so scripts, fonts or images from other sites and inline scripts do not run. After changing it, run `bash scripts/ops/setup-pardus.sh` (with `--with-tls` if you use HTTPS) to rebuild the web image.

### Login Limits

- **Per device (IP):** `AUTH_RATE_LIMIT_MAX` attempts per `AUTH_RATE_LIMIT_WINDOW_MS`.
- **Per username:** after 5 failed logins in a row, that username must wait 30 seconds. The wait doubles with each further failure, up to 5 minutes, and applies even to the correct password. A successful login clears it, and so does restarting the `farabi-api` container.

### Book Details and Covers (Internet Access)

When someone adds a book from home, the server looks up its ISBN in the school catalog, then among books it found online before, then at Google Books and Open Library. Browsers never contact these sites. The server sends them the ISBN and nothing about the student or the school.

The server also looks for covers there, in the background and one book at a time:

- **By ISBN**, soon after a title with an ISBN but no cover is added or imported.
- **For all titles without a cover**, when an administrator starts "Eksik Kapakları İnternetten Tamamla" in "Ayarlar & Yedek". Titles without an ISBN are looked up by title and author, and skipped unless both clearly match; misspelled titles get no cover. The sources ask for a slow pace, so allow one to two hours for 1,400 books. The job goes on when the page is closed, continues after a restart, and can be paused or cancelled.

It sends only the ISBN, or the title and author. Covers are checked, stored in the database and served by FARABİ itself. Covers that staff uploaded or removed are never changed.


- **Without internet** everything keeps working: the student types the title and author, and the book is marked "ISBN doğrulanmadı". The search gives up after 4.5 seconds at most. A cover job pauses itself and can be resumed later; new titles are tried again up to five times over about four days.
- **Firewall:** allow outgoing HTTPS (443) from the server to `www.googleapis.com`, `openlibrary.org`, `covers.openlibrary.org` and `*.archive.org`, and with a Google Books key also to `books.google.com` and `books.googleusercontent.com`.
- **Google Books key:** Google refuses requests without an API key (daily quota 0, checked in December 2026), so without one only Open Library is used, also for covers. If the daily quota of the key is used up, a cover job pauses; resume it the next day. To use Google Books, create a key for the "Books API" in the Google Cloud console, restrict it to that API, and set `GOOGLE_BOOKS_API_KEY` in `.env.lan`.
- **To turn it off,** set `BOOK_METADATA_ONLINE=false` in `.env.lan`.

After changing `.env.lan`, run `bash scripts/ops/setup-pardus.sh` again (with `--with-tls` if you use HTTPS).

### Logs

Logs hold no student names, school numbers, search text or card tokens. Docker keeps up to 5 files of 10 MB per container. Rotation applies to containers created after this setting was added, so run `bash scripts/ops/setup-pardus.sh` once after upgrading. Recreating the containers also removes their old log files.

## 5. Automated Daily Backups (14-Day Rotation)

Run a manual backup at any time:

```bash
bash scripts/ops/backup-db.sh
```

Backups are saved under `./backups/` (`chmod 700`) as:
- `farabi-db-YYYY-MM-DD_HHMMSS.dump` (`chmod 600`, PostgreSQL custom format verified with `pg_restore --list`)
- `farabi-db-YYYY-MM-DD_HHMMSS.dump.sha256` (integrity checksum)

Files older than `BACKUP_RETENTION_DAYS` (default `14`) are automatically pruned, including the backups taken before an upgrade or a restore. Only this command and the scheduled one prune.

To schedule weekday backups at 17:00, open `crontab -e` and add this single line:

```cron
0 17 * * 1-5 cd /path/to/Farabi && mkdir -p backups && /usr/bin/env bash scripts/ops/backup-db.sh >> backups/farabi-backup.log 2>&1
```

Replace `/path/to/Farabi` with your project folder. Add the entry to the crontab of the user who runs FARABİ (a member of the `docker` group); `root` is not needed. The log is written to `backups/farabi-backup.log` inside the project. Check it after the first scheduled run: a successful backup logs `Yedekleme tamamlandı`.

### Checking That Backups Still Run

School administrators see the date and age of the last backup at the top of **Ayarlar & Yedek**. When there is no recorded backup, or the last one is more than 75 hours old, a `!` also appears next to that menu item on every page. The limit allows for the weekend between Friday's and Monday's backup, so one missed weekday shows up after about three days, and holidays longer than a weekend trigger it too.

The record is written after the backup file has been verified. It does not notice when backup files are deleted or the disk fails later, so keep the weekly USB copy.

### Off-Site USB Backup Copy

Once a week, copy the newest `.dump` and `.sha256` files to a dedicated encrypted USB drive stored outside the library PC:

```bash
ls -t backups/farabi-db-*.dump* | head -n 2 | xargs -I{} cp "{}" /media/$USER/FARABI_YEDEK/
```

## 6. Disaster Recovery (`restore-db.sh`)

To restore a backup into the running LAN stack:

```bash
bash scripts/ops/restore-db.sh backups/farabi-db-YYYY-MM-DD_HHMMSS.dump
```

The script:
1. Verifies the matching `.sha256` checksum if present.
2. Prompts for explicit Turkish confirmation (`EVET`).
3. Loads the backup into a separate database and applies any migrations it is missing. FARABİ stays in use meanwhile.
4. Stops `farabi-api` and takes a safety backup of the current database, named `farabi-db-…-geri-yukleme-oncesi.dump`.
5. Swaps the two databases in one step, deletes the old one and starts `farabi-api` again.

If anything fails before the swap, including the safety backup, the current database stays as it was. To undo a restore, restore the safety backup.

During the restore the disk must hold the current database, the restored one and the safety backup. Take a new backup afterwards: the restored database only knows about backups older than itself, so **Ayarlar & Yedek** may show a warning until then.

If the current database is too damaged to be backed up, add `--guvenlik-yedegi-alma`. The script then skips the safety backup and keeps the damaged database under the name it prints.

For automated CI/smoke verification, pass `--yes` to skip the interactive prompt.

## 7. Automated Stack Smoke Verification

To run a full isolated end-to-end verification (builds images, boots containers on port `18080`, applies migrations & synthetic seed, tests Nginx reverse-proxy login/cookies, catalog query, offline Turkish PDF label generation, `pg_dump` backup + SHA-256, `pg_restore`, and cleans up all temporary volumes/files):

```bash
bash scripts/ops/verify-lan-stack.sh
```

## 8. İsteğe Bağlı Yerel Ağ HTTPS/TLS Kurulumu (`--with-tls` — Kamera Barkod Okuma)

Mobil cihazlar ve okul ağı (LAN) tarayıcıları, kamera erişimini (`getUserMedia`) güvenlik nedeniyle yalnızca **HTTPS** veya `localhost` üzerinde açar. Kamera ile barkod okumak için isteğe bağlı yerel HTTPS profilini (`8443`) etkinleştirebilirsiniz:

```bash
bash scripts/ops/setup-pardus.sh --with-tls
```

Bundan sonraki güncellemelerde de betiği `--with-tls` ile çalıştırın; aksi hâlde HTTPS adresi kapanır.

### HTTPS Açılınca Neler Değişir?

- `.env.lan` içinde `COOKIE_SECURE=true` yapılır: tarayıcı oturum çerezini yalnızca HTTPS üzerinden saklar ve gönderir.
- `http://<LAN_IP>:8080` adresini açan bilgisayarlar otomatik olarak `https://<LAN_IP>:8443` adresine yönlendirilir. **FARABİ kullanılan bütün bilgisayarlara aşağıdaki kök sertifikayı kurun**; kurulmayan bilgisayarda tarayıcı güvenlik uyarısı gösterir.
- Kiosk bağlantıları (`/?kiosk=…`) ve basılı raf QR kodları HTTP üzerinden, sertifikasız çalışmaya devam eder. FARABİ'yi daha önce HTTPS ile açmış bir tarayıcıda ise kiosk da HTTPS ile açılır; böylece açık kalmış personel oturumu kioska geçerken kapatılabilir.
- Sunucu bilgisayarındaki `http://127.0.0.1:8080` adresi yönlendirilmez.

HTTPS'ten vazgeçmek için `.env.lan` içinde `COOKIE_SECURE=false` yapın ve `bash scripts/ops/setup-pardus.sh` komutunu `--with-tls` olmadan çalıştırın.

Alternatif olarak yalnızca sertifikaları üretip/yenilemek için (`COOKIE_SECURE=true` ayarını da yapar; ardından yukarıdaki komutu çalıştırın):

```bash
bash scripts/ops/setup-lan-tls.sh
```

> Bu işlem tamamen çevrimdışı (`openssl`) çalışır; `docker/tls/` altında oluşturulan özel anahtarlar ve sertifikalar `.gitignore` tarafından korunur ve asla depoya eklenmez.

### Güvenlik Duvarı (Port 8443)

Okul yerel ağında `8443/tcp` bağlantı noktasına izin verin:

```bash
sudo ufw allow 8443/tcp
sudo ufw reload
```

### Android / Pardus Cihazlarda Kök Sertifikaya Güvenme

Kamera izninin uyarısız açılması için `docker/tls/farabi-lan-ca.crt` dosyasını cihazlara bir kez kurun:

- **Android:** `Ayarlar → Güvenlik → Şifreleme ve kimlik bilgileri → Sertifika yükle → CA sertifikası` yolunu izleyerek `farabi-lan-ca.crt` dosyasını seçin.
- **Pardus / Debian:** Dosyayı `/usr/local/share/ca-certificates/farabi-lan-ca.crt` konumuna kopyalayıp `sudo update-ca-certificates` komutunu çalıştırın (Chrome/Chromium için gerekirse Ayarlar → Gizlilik ve güvenlik → Güvenlik → Sertifikaları yönet bölümünden **Yetkililer** sekmesine ekleyin).

Kurulum tamamlandıktan sonra `https://<LAN_IP>:8443` adresinden bağlanıp Dolaşım Masası ve Katalog sayfalarındaki **Kamera** düğmesini kullanabilirsiniz.

