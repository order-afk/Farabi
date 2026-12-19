#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.lan.yml}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.lan}"
ENV_EXAMPLE="${REPO_ROOT}/.env.lan.example"
WITH_DEMO_SEED=false

for arg in "$@"; do
  case "$arg" in
    --with-demo-seed)
      WITH_DEMO_SEED=true
      ;;
    -h|--help)
      echo "Kullanım: bash scripts/ops/setup-pardus.sh [--with-demo-seed]"
      echo "  --with-demo-seed  Sadece test/pilot kurulumlarında sentetik örnek verileri yükler."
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

echo "==> [2/5] Ortam yapılandırması (.env.lan) kontrol ediliyor..."
if [[ ! -f "${ENV_FILE}" ]]; then
  if [[ ! -f "${ENV_EXAMPLE}" ]]; then
    echo "HATA: Şablon dosyası bulunamadı: ${ENV_EXAMPLE}" >&2
    exit 1
  fi

  PG_PASS="$(openssl rand -hex 32)"
  JWT_ACCESS="$(openssl rand -hex 32)"
  JWT_REFRESH="$(openssl rand -hex 32)"

  (
    umask 077
    sed \
      -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${PG_PASS}|" \
      -e "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=${JWT_ACCESS}|" \
      -e "s|^JWT_REFRESH_SECRET=.*|JWT_REFRESH_SECRET=${JWT_REFRESH}|" \
      "${ENV_EXAMPLE}" > "${ENV_FILE}"
  )
  chmod 600 "${ENV_FILE}"
  echo "  -> Yeni .env.lan dosyası güçlü rastgele anahtarlarla oluşturuldu (chmod 600)."
else
  echo "  -> Mevcut .env.lan dosyası korundu (üzerine yazılmadı)."
fi

# Read FARABI_PORT and DB credentials safely for messaging & migrations.
set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

FARABI_PORT="${FARABI_PORT:-8080}"
POSTGRES_DB="${POSTGRES_DB:-farabi}"
POSTGRES_USER="${POSTGRES_USER:-farabi}"

compose_cmd=(docker compose)
if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
  compose_cmd+=(-p "${COMPOSE_PROJECT_NAME}")
fi
compose_cmd+=(-f "${COMPOSE_FILE}" --env-file "${ENV_FILE}")

echo "==> [3/5] FARABİ LAN konteynerleri derlenip başlatılıyor..."
"${compose_cmd[@]}" up -d --build

echo "==> [4/5] PostgreSQL veritabanı sağlığı ve şema geçişleri kontrol ediliyor..."
for _ in $(seq 1 30); do
  if "${compose_cmd[@]}" exec -T postgres pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

HAS_SCHEMA="$("${compose_cmd[@]}" exec -T postgres psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -At -c \
  "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'schools');")"

if [[ "${HAS_SCHEMA}" != "t" ]]; then
  shopt -s nullglob
  mapfile -t MIGRATIONS < <(LC_ALL=C printf '%s\n' "${REPO_ROOT}"/database/migrations/*.sql | sort)
  shopt -u nullglob
  if [[ ${#MIGRATIONS[@]} -eq 0 ]]; then
    echo "HATA: database/migrations/*.sql altında geçiş dosyası bulunamadı." >&2
    exit 1
  fi
  for migration in "${MIGRATIONS[@]}"; do
    echo "  -> Uygulanıyor: $(basename "${migration}")"
    "${compose_cmd[@]}" exec -T postgres \
      psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -v ON_ERROR_STOP=1 < "${migration}" >/dev/null
  done
  echo "  -> Veritabanı şeması başarıyla oluşturuldu."
else
  echo "  -> Veritabanı şeması zaten mevcut; başlangıç migration adımı atlandı."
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

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
if [[ -z "${LAN_IP}" ]]; then
  LAN_IP="127.0.0.1"
fi

echo ""
echo "FARABİ Okul Ağı (LAN) kurulumu tamamlandı."
echo "Yerel erişim : http://127.0.0.1:${FARABI_PORT}"
echo "Okul ağı URL : http://${LAN_IP}:${FARABI_PORT}"
echo "Not: Günlük yedekleme için crontab'a scripts/ops/backup-db.sh eklemeyi unutmayın."
