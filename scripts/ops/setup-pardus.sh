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

if [[ "${WITH_TLS}" == "true" && "${COOKIE_SECURE:-}" != "true" ]]; then
  echo "HATA: HTTPS için ${ENV_FILE} içinde COOKIE_SECURE=true olmalıdır. FARABİ başlatılmadı." >&2
  exit 1
fi

compose_cmd=(docker compose)
if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
  compose_cmd+=(-p "${COMPOSE_PROJECT_NAME}")
fi
compose_cmd+=(-f "${COMPOSE_FILE}")
if [[ "${WITH_TLS}" == "true" ]]; then
  compose_cmd+=(-f "${TLS_COMPOSE_FILE}")
fi
compose_cmd+=(--env-file "${ENV_FILE}")

# Tries a command for up to a minute.
wait_for() {
  for _ in $(seq 1 30); do
    if "$@" >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

# An installed version keeps running until the new images are built. The new API starts only after
# the schema is up to date.
echo "==> [3/5] FARABİ LAN konteynerleri derleniyor ve veritabanı başlatılıyor..."
"${compose_cmd[@]}" build
"${compose_cmd[@]}" up -d postgres
if ! wait_for "${compose_cmd[@]}" exec -T postgres pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}"; then
  echo "HATA: PostgreSQL bir dakika içinde hazır olmadı. Yeni sürüm başlatılmadı." >&2
  exit 1
fi

echo "==> [4/5] Veritabanı şema geçişleri uygulanıyor ve FARABİ başlatılıyor..."
COMPOSE_FILE="${COMPOSE_FILE}" ENV_FILE="${ENV_FILE}" bash "${SCRIPT_DIR}/migrate-db.sh"
"${compose_cmd[@]}" up -d

if [[ "${WITH_DEMO_SEED}" == "true" ]]; then
  echo "  -> Sentetik örnek veriler (--with-demo-seed) yükleniyor..."
  "${compose_cmd[@]}" exec -T -e NODE_ENV=development farabi-api \
    ./node_modules/.bin/tsx ../../database/seeds/seed.ts
  echo "  -> Sentetik örnek veriler yüklendi."
fi

echo "==> [5/5] Servislerin sağlık durumu bekleniyor..."
for endpoint in healthz health; do
  if ! wait_for "${compose_cmd[@]}" exec -T farabi-web wget -q -O /dev/null "http://127.0.0.1/${endpoint}"; then
    echo "HATA: FARABİ bir dakika içinde hazır olmadı (/${endpoint}). Günlükler: docker compose logs farabi-api" >&2
    exit 1
  fi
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
if [[ "${WITH_TLS}" != "true" && "${COOKIE_SECURE:-}" == "true" ]]; then
  cat >&2 <<'EOF'
UYARI: COOKIE_SECURE=true, ancak yerel HTTPS profili başlatılmadı. http:// adresinden giriş
yapanların oturumu sayfa yenilenince kapanır.
  - Yerel HTTPS kullanıyorsanız: bash scripts/ops/setup-pardus.sh --with-tls
  - Yalnızca HTTP kullanacaksanız: .env.lan içinde COOKIE_SECURE=false yapıp bu betiği yeniden çalıştırın.
  - HTTPS bağlantısını başka bir sunucu sağlıyorsa bir şey yapmanız gerekmez.
EOF
fi
echo "Not: Günlük yedekleme için crontab'a scripts/ops/backup-db.sh eklemeyi unutmayın."
