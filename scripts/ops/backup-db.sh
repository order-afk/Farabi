#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.lan.yml}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.lan}"
BACKUP_DIR="${BACKUP_DIR:-${REPO_ROOT}/backups}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "HATA: Ortam dosyası bulunamadı: ${ENV_FILE}" >&2
  echo "Önce bash scripts/ops/setup-pardus.sh komutunu çalıştırın." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

POSTGRES_DB="${POSTGRES_DB:-farabi}"
POSTGRES_USER="${POSTGRES_USER:-farabi}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

compose_cmd=(docker compose)
if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
  compose_cmd+=(-p "${COMPOSE_PROJECT_NAME}")
fi
compose_cmd+=(-f "${COMPOSE_FILE}" --env-file "${ENV_FILE}")

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

TIMESTAMP="$(date +%Y-%m-%d_%H%M%S)"
DUMP_FILE="${BACKUP_DIR}/farabi-db-${TIMESTAMP}.dump"
SUM_FILE="${DUMP_FILE}.sha256"

echo "==> FARABİ veritabanı yedeği alınıyor: ${DUMP_FILE}"
(
  umask 077
  "${compose_cmd[@]}" exec -T postgres \
    pg_dump -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" -Fc > "${DUMP_FILE}"
)
chmod 600 "${DUMP_FILE}"

if [[ ! -s "${DUMP_FILE}" ]]; then
  echo "HATA: Oluşturulan yedek dosyası boş!" >&2
  rm -f "${DUMP_FILE}"
  exit 1
fi

echo "==> Yedek bütünlüğü pg_restore --list ile doğrulanıyor..."
"${compose_cmd[@]}" exec -T postgres pg_restore --list < "${DUMP_FILE}" >/dev/null

(
  cd "${BACKUP_DIR}"
  sha256sum "$(basename "${DUMP_FILE}")" > "$(basename "${SUM_FILE}")"
)
chmod 600 "${SUM_FILE}"

echo "==> ${RETENTION_DAYS} günden eski yedekler temizleniyor..."
find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name "farabi-db-*.dump" -o -name "farabi-db-*.dump.sha256" \) -mtime +"${RETENTION_DAYS}" -delete

echo "Yedekleme tamamlandı:"
echo "  Dosya  : ${DUMP_FILE}"
echo "  Özet   : ${SUM_FILE}"
echo "  Boyut  : $(du -h "${DUMP_FILE}" | awk '{print $1}')"
