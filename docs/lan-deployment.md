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

## 5. Automated Daily Backups (14-Day Rotation)

Run a manual backup at any time:

```bash
bash scripts/ops/backup-db.sh
```

Backups are saved under `./backups/` (`chmod 700`) as:
- `farabi-db-YYYY-MM-DD_HHMMSS.dump` (`chmod 600`, PostgreSQL custom format verified with `pg_restore --list`)
- `farabi-db-YYYY-MM-DD_HHMMSS.dump.sha256` (integrity checksum)

Files older than `BACKUP_RETENTION_DAYS` (default `14`) are automatically pruned.

To schedule weekday backups at 17:00, open `crontab -e` and add:

```cron
0 17 * * 1-5 cd /path/to/Farabi && /usr/bin/env bash scripts/ops/backup-db.sh >> /var/log/farabi-backup.log 2>&1
```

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
