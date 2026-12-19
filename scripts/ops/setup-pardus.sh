#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.lan.yml}"
TLS_COMPOSE_FILE="${TLS_COMPOSE_FILE:-${REPO_ROOT}/docker-compose.lan.tls.yml}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.lan}"
ENV_EXAMPLE="${REPO_ROOT}/.env.lan.example"
WITH_DEMO_SEED=false
WITH_TLS=false

for arg in "$@"; do
  case "$arg" in
    --with-demo-seed)
      WITH_DEMO_SEED=true
      ;;
    --with-tls)
      WITH_TLS=true
      ;;
    -h|--help)
      echo "Kullanım: bash scripts/ops/setup-pardus.sh [--with-demo-seed] [--with-tls]"
      echo "  --with-demo-seed  Sadece test/pilot kurulumlarında sentetik örnek verileri yükler."
      echo "  --with-tls        Yerel okul ağı kamera taraması için HTTPS (port 8443) profilini etkinleştirir."
      exit 0
      ;;
    *)
      echo "HATA: Bilinmeyen parametre: ${arg}" >&2
      exit 1
      ;;
  esac
done

echo "==> [1/5] Docker ve Docker Compose gereksinimleri kontrol ediliyor..."
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  cat >&2 <<'EOF'
HATA: Docker veya Docker Compose (v2) kurulu değil.
Pardus 23 / Debian 12 üzerinde kurulum için şu komutları çalıştırın:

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

Kurulumdan sonra oturumu kapatıp yeniden açın ve bu betiği tekrar çalıştırın.
EOF
  exit 1
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "HATA: Rastgele gizli anahtar üretmek için openssl gereklidir (sudo apt-get install -y openssl)." >&2
  exit 1
fi

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"

echo "==> [2/5] Ortam yapılandırması (.env.lan) kontrol ediliyor..."
if [[ ! -f "${ENV_FILE}" ]]; then
  if [[ ! -f "${ENV_EXAMPLE}" ]]; then
    echo "HATA: Şablon dosyası bulunamadı: ${ENV_EXAMPLE}" >&2
    exit 1
  fi

  PG_PASS="$(openssl rand -hex 32)"
  JWT_ACCESS="$(openssl rand -hex 32)"
  JWT_REFRESH="$(openssl rand -hex 32)"
  INIT_PORT="$(awk -F= '/^FARABI_PORT=/{print $2; exit}' "${ENV_EXAMPLE}")"
  INIT_PORT="${INIT_PORT:-8080}"

  sed_args=(
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${PG_PASS}|"
    -e "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=${JWT_ACCESS}|"
    -e "s|^JWT_REFRESH_SECRET=.*|JWT_REFRESH_SECRET=${JWT_REFRESH}|"
  )
  if [[ -n "${LAN_IP}" && "${LAN_IP}" != "127.0.0.1" ]]; then
    sed_args+=(-e "s|^CORS_ORIGINS=\(.*\)|CORS_ORIGINS=\1,http://${LAN_IP}:${INIT_PORT}|")
  fi

  (
    umask 077
    sed "${sed_args[@]}" "${ENV_EXAMPLE}" > "${ENV_FILE}"
  )
  chmod 600 "${ENV_FILE}"
  echo "  -> Yeni .env.lan dosyası güçlü rastgele anahtarlarla oluşturuldu (chmod 600)."
else
  echo "  -> Mevcut .env.lan dosyası korundu (üzerine yazılmadı)."
fi

if [[ "${WITH_TLS}" == "true" ]]; then
  echo "  -> Yerel LAN TLS sertifikaları hazırlanıyor (--with-tls)..."
  ENV_FILE="${ENV_FILE}" bash "${SCRIPT_DIR}/setup-lan-tls.sh"
fi

# Read FARABI_PORT, FARABI_TLS_PORT and DB credentials safely for messaging & migrations.
set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

FARABI_PORT="${FARABI_PORT:-8080}"
FARABI_TLS_PORT="${FARABI_TLS_PORT:-8443}"
POSTGRES_DB="${POSTGRES_DB:-farabi}"
POSTGRES_USER="${POSTGRES_USER:-farabi}"

compose_cmd=(docker compose)
if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
  compose_cmd+=(-p "${COMPOSE_PROJECT_NAME}")
fi
compose_cmd+=(-f "${COMPOSE_FILE}")
if [[ "${WITH_TLS}" == "true" ]]; then
  compose_cmd+=(-f "${TLS_COMPOSE_FILE}")
fi
compose_cmd+=(--env-file "${ENV_FILE}")

echo "==> [3/5] FARABİ LAN konteynerleri derlenip başlatılıyor..."
"${compose_cmd[@]}" up -d --build

echo "==> [4/5] PostgreSQL veritabanı sağlığı ve şema geçişleri kontrol ediliyor..."
for _ in $(seq 1 30); do
  if "${compose_cmd[@]}" exec -T postgres pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

"${compose_cmd[@]}" exec -T postgres psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -v ON_ERROR_STOP=1 >/dev/null <<'EOF'
CREATE TABLE IF NOT EXISTS schema_migrations (
  filename TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO schema_migrations (filename)
SELECT '0000_init_farabi.sql'
WHERE EXISTS (
  SELECT 1 FROM information_schema.tables
  WHERE table_schema = 'public' AND table_name = 'schools'
)
AND NOT EXISTS (SELECT 1 FROM schema_migrations)
ON CONFLICT (filename) DO NOTHING;
EOF

shopt -s nullglob
mapfile -t MIGRATIONS < <(LC_ALL=C printf '%s\n' "${REPO_ROOT}"/database/migrations/*.sql | sort)
shopt -u nullglob
if [[ ${#MIGRATIONS[@]} -eq 0 ]]; then
  echo "HATA: database/migrations/*.sql altında geçiş dosyası bulunamadı." >&2
  exit 1
fi

APPLIED_COUNT=0
for migration in "${MIGRATIONS[@]}"; do
  MIGRATION_NAME="$(basename "${migration}")"
  ESCAPED_NAME="${MIGRATION_NAME//\'/\'\'}"
  IS_APPLIED="$("${compose_cmd[@]}" exec -T postgres psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -At -c \
    "SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE filename = '${ESCAPED_NAME}');")"
  if [[ "${IS_APPLIED}" == "t" ]]; then
    continue
  fi
  echo "  -> Uygulanıyor: ${MIGRATION_NAME}"
  "${compose_cmd[@]}" exec -T postgres \
    psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -v ON_ERROR_STOP=1 < "${migration}" >/dev/null
  "${compose_cmd[@]}" exec -T postgres psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -v ON_ERROR_STOP=1 -c \
    "INSERT INTO schema_migrations (filename) VALUES ('${ESCAPED_NAME}') ON CONFLICT (filename) DO NOTHING;" >/dev/null
  APPLIED_COUNT=$((APPLIED_COUNT + 1))
done
if [[ "${APPLIED_COUNT}" -gt 0 ]]; then
  echo "  -> ${APPLIED_COUNT} yeni veritabanı geçişi başarıyla uygulandı."
else
  echo "  -> Tüm veritabanı geçişleri zaten uygulanmış."
fi

if [[ "${WITH_DEMO_SEED}" == "true" ]]; then
  echo "  -> Sentetik örnek veriler (--with-demo-seed) yükleniyor..."
  "${compose_cmd[@]}" exec -T -e NODE_ENV=development farabi-api \
    ./node_modules/.bin/tsx ../../database/seeds/seed.ts
  echo "  -> Sentetik örnek veriler yüklendi."
fi

echo "==> [5/5] Servislerin sağlık durumu bekleniyor..."
for _ in $(seq 1 30); do
  if "${compose_cmd[@]}" exec -T farabi-web wget -q -O /dev/null http://127.0.0.1/healthz >/dev/null 2>&1 && \
     "${compose_cmd[@]}" exec -T farabi-web wget -q -O /dev/null http://127.0.0.1/health >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

DISPLAY_LAN_IP="${LAN_IP:-127.0.0.1}"

echo ""
echo "FARABİ Okul Ağı (LAN) kurulumu tamamlandı."
echo "Yerel erişim : http://127.0.0.1:${FARABI_PORT}"
echo "Okul ağı URL : http://${DISPLAY_LAN_IP}:${FARABI_PORT}"
if [[ "${WITH_TLS}" == "true" ]]; then
  echo "HTTPS URL    : https://${DISPLAY_LAN_IP}:${FARABI_TLS_PORT}"
  echo "Kök CA yolu  : ${REPO_ROOT}/docker/tls/farabi-lan-ca.crt"
fi
echo "Not: Günlük yedekleme için crontab'a scripts/ops/backup-db.sh eklemeyi unutmayın."
