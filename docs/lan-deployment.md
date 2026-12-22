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
3. Builds and starts `postgres`, `farabi-api`, and `farabi-web` with `docker-compose.lan.yml`.
4. Applies SQL migrations from `database/migrations/` if the schema has not been initialized yet.
5. Prints the school LAN URL (`http://<LAN_IP>:8080`).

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

This allows the browser to store the `HttpOnly; SameSite=Lax` refresh cookie (`farabi_refresh_token`) over `http://<LAN_IP>:8080`. If you ever place an HTTPS reverse proxy (e.g., Caddy, Nginx TLS, or Cloudflare Tunnel) in front of FARABİ, change `COOKIE_SECURE=true` in `.env.lan` and recreate the `farabi-api` container.

`TRUST_PROXY=true` trusts only the bundled nginx container, which replaces any `X-Forwarded-For` header sent by the client. If you add another proxy in front of FARABİ, nginx sees that proxy as the only client, so the whole school shares one login rate limit. Restore the real address in nginx first with `set_real_ip_from <proxy IP>` and `real_ip_header X-Forwarded-For`.

### Login Limits

- **Per device (IP):** `AUTH_RATE_LIMIT_MAX` attempts per `AUTH_RATE_LIMIT_WINDOW_MS`.
- **Per username:** after 5 failed logins in a row, that username must wait 30 seconds. The wait doubles with each further failure, up to 5 minutes, and applies even to the correct password. A successful login clears it, and so does restarting the `farabi-api` container.

### Logs

Logs hold no student names, school numbers, search text or card tokens. Docker keeps up to 5 files of 10 MB per container. Rotation applies to containers created after this setting was added, so run `docker compose -f docker-compose.lan.yml --env-file .env.lan up -d --build` once after upgrading. Recreating the containers also removes their old log files.

## 5. Automated Daily Backups (14-Day Rotation)

Run a manual backup at any time:

```bash
bash scripts/ops/backup-db.sh
```

Backups are saved under `./backups/` (`chmod 700`) as:
- `farabi-db-YYYY-MM-DD_HHMMSS.dump` (`chmod 600`, PostgreSQL custom format verified with `pg_restore --list`)
- `farabi-db-YYYY-MM-DD_HHMMSS.dump.sha256` (integrity checksum)

Files older than `BACKUP_RETENTION_DAYS` (default `14`) are automatically pruned.

To schedule weekday backups at 17:00, open `crontab -e` and add this single line:

```cron
0 17 * * 1-5 cd /path/to/Farabi && mkdir -p backups && /usr/bin/env bash scripts/ops/backup-db.sh >> backups/farabi-backup.log 2>&1
```

Replace `/path/to/Farabi` with your project folder. Add the entry to the crontab of the user who runs FARABİ (a member of the `docker` group); `root` is not needed. The log is written to `backups/farabi-backup.log` inside the project. Check it after the first scheduled run: a successful backup logs `Yedekleme tamamlandı`.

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
2. Prompts for explicit Turkish confirmation (`EVET`) before overwriting data.
3. Terminates active client connections cleanly.
4. Runs `pg_restore --clean --if-exists --no-owner --no-privileges`.
5. Confirms database readiness with `pg_isready`.

For automated CI/smoke verification, pass `--yes` to skip the interactive prompt.

## 7. Automated Stack Smoke Verification

To run a full isolated end-to-end verification (builds images, boots containers on port `18080`, applies migrations & synthetic seed, tests Nginx reverse-proxy login/cookies, catalog query, offline Turkish PDF label generation, `pg_dump` backup + SHA-256, `pg_restore`, and cleans up all temporary volumes/files):

```bash
bash scripts/ops/verify-lan-stack.sh
```

## 8. İsteğe Bağlı Yerel Ağ HTTPS/TLS Kurulumu (`--with-tls` — Kamera Barkod Okuma)

Mobil cihazlar ve okul ağı (LAN) tarayıcıları, kamera erişimini (`getUserMedia`) güvenlik nedeniyle yalnızca **HTTPS** veya `localhost` üzerinde açar. Masaüstü bilgisayarlar `http://<LAN_IP>:8080` üzerinden çalışmaya devam ederken, kamera ile barkod okumak için isteğe bağlı yerel HTTPS profilini (`8443`) etkinleştirebilirsiniz:

```bash
bash scripts/ops/setup-pardus.sh --with-tls
```

Alternatif olarak yalnızca sertifikaları üretip/yenilemek için:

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

