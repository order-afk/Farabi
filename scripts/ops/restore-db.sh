#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.lan.yml}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.lan}"

DUMP_FILE=""
AUTO_YES=false

for arg in "$@"; do
  case "$arg" in
    --yes)
      AUTO_YES=true
      ;;
    -h|--help)
      echo "Kullanım: bash scripts/ops/restore-db.sh <yedek.dump> [--yes]"
      exit 0
      ;;
    *)
      if [[ -z "${DUMP_FILE}" ]]; then
        DUMP_FILE="$arg"
      else
        echo "HATA: Beklenmeyen parametre: ${arg}" >&2
        exit 1
      fi
      ;;
  esac
done

if [[ -z "${DUMP_FILE}" ]]; then
  echo "HATA: Geri yüklenecek .dump dosyasının yolunu belirtin." >&2
  echo "Kullanım: bash scripts/ops/restore-db.sh backups/farabi-db-YYYY-MM-DD_HHMMSS.dump" >&2
  exit 1
fi

if [[ ! -f "${DUMP_FILE}" || ! -s "${DUMP_FILE}" ]]; then
  echo "HATA: Yedek dosyası bulunamadı veya boş: ${DUMP_FILE}" >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "HATA: Ortam dosyası bulunamadı: ${ENV_FILE}" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

POSTGRES_DB="${POSTGRES_DB:-farabi}"
POSTGRES_USER="${POSTGRES_USER:-farabi}"

compose_cmd=(docker compose)
if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
  compose_cmd+=(-p "${COMPOSE_PROJECT_NAME}")
fi
compose_cmd+=(-f "${COMPOSE_FILE}" --env-file "${ENV_FILE}")

SUM_FILE="${DUMP_FILE}.sha256"
if [[ -f "${SUM_FILE}" ]]; then
  echo "==> SHA-256 bütünlük kontrolü yapılıyor..."
  (
    cd "$(dirname "${DUMP_FILE}")"
    sha256sum -c "$(basename "${SUM_FILE}")"
  )
else
  echo "UYARI: Eşleşen .sha256 dosyası bulunamadı, özet kontrolü atlandı."
fi

if [[ "${AUTO_YES}" != "true" ]]; then
  echo ""
  echo "DİKKAT: Bu işlem '${POSTGRES_DB}' veritabanındaki MEVCUT TÜM VERİLERİ silecek"
  echo "ve '${DUMP_FILE}' yedeğinden geri yükleyecektir."
  read -r -p "Devam etmek için büyük harfle 'EVET' yazın: " CONFIRM
  if [[ "${CONFIRM}" != "EVET" ]]; then
    echo "İşlem kullanıcı tarafından iptal edildi."
    exit 0
  fi
fi

echo "==> Aktif veritabanı bağlantıları kapatılıyor..."
"${compose_cmd[@]}" exec -T postgres psql -U "${POSTGRES_USER}" -d postgres -v ON_ERROR_STOP=1 -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${POSTGRES_DB}' AND pid <> pg_backend_pid();" >/dev/null

echo "==> Yedek pg_restore ile geri yükleniyor..."
"${compose_cmd[@]}" exec -T postgres \
  pg_restore --clean --if-exists --no-owner --no-privileges \
  -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" < "${DUMP_FILE}"

echo "==> Veritabanı hazır oluş kontrolü yapılıyor..."
"${compose_cmd[@]}" exec -T postgres pg_isready -U "${POSTGRES_USER}" -d "${POSTGRES_DB}"

echo "==> API bağlantı havuzunu yenilemek için farabi-api yeniden başlatılıyor..."
"${compose_cmd[@]}" restart farabi-api >/dev/null 2>&1 || true

echo "Geri yükleme başarıyla tamamlandı: ${DUMP_FILE}"
