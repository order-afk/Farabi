#!/usr/bin/env bash
# Restores a backup. The backup is first loaded and migrated in a separate database, so the current
# one is only replaced, in a single step, once everything else has worked.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.lan.yml}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.lan}"

DUMP_FILE=""
AUTO_YES=false
SAFETY_BACKUP=true

for arg in "$@"; do
  case "$arg" in
    --yes)
      AUTO_YES=true
      ;;
    --guvenlik-yedegi-alma)
      SAFETY_BACKUP=false
      ;;
    -h|--help)
      echo "Kullanım: bash scripts/ops/restore-db.sh <yedek.dump> [--yes] [--guvenlik-yedegi-alma]"
      echo "  --yes                   Onay sorusunu atlar."
      echo "  --guvenlik-yedegi-alma  Yalnızca mevcut veritabanı yedeklenemeyecek kadar bozuksa kullanın."
      echo "                          Mevcut veritabanı silinmez, başka bir adla saklanır."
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
  echo "DİKKAT: '${POSTGRES_DB}' veritabanındaki MEVCUT TÜM VERİLERİN yerine"
  echo "'${DUMP_FILE}' yedeğindeki veriler geçecektir."
  if [[ "${SAFETY_BACKUP}" == "true" ]]; then
    echo "Önce mevcut verilerin güvenlik yedeği alınır."
  else
    echo "Güvenlik yedeği ALINMAYACAK; mevcut veritabanı başka bir adla saklanacak."
  fi
  read -r -p "Devam etmek için büyük harfle 'EVET' yazın: " CONFIRM
  if [[ "${CONFIRM}" != "EVET" ]]; then
    echo "İşlem kullanıcı tarafından iptal edildi."
    exit 0
  fi
fi

NEW_DB="${POSTGRES_DB}_geri_yukleme"
OLD_DB="${POSTGRES_DB}_onceki_$(date +%Y%m%d%H%M%S)"
API_STOPPED=false
REPLACED=false

admin_psql() {
  "${compose_cmd[@]}" exec -T postgres \
    psql -X -q -At -U "${POSTGRES_USER}" -d postgres -v ON_ERROR_STOP=1 "$@" </dev/null
}

finish() {
  local code=$?
  if [[ "${REPLACED}" != "true" ]]; then
    admin_psql -c "DROP DATABASE IF EXISTS \"${NEW_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
    if [[ ${code} -ne 0 ]]; then
      echo "HATA: Geri yükleme tamamlanamadı; mevcut veritabanı değiştirilmedi." >&2
    fi
  fi
  if [[ "${API_STOPPED}" == "true" ]]; then
    echo "==> farabi-api yeniden başlatılıyor..."
    if ! "${compose_cmd[@]}" start farabi-api >/dev/null 2>&1; then
      echo "UYARI: farabi-api başlatılamadı. Başlatmak için: bash scripts/ops/setup-pardus.sh" >&2
    fi
  fi
}
trap finish EXIT

echo "==> Yedek ayrı bir veritabanına yükleniyor (mevcut veritabanı kullanımda kalıyor)..."
admin_psql -c "DROP DATABASE IF EXISTS \"${NEW_DB}\" WITH (FORCE);" 2>/dev/null
admin_psql -c "CREATE DATABASE \"${NEW_DB}\";"
"${compose_cmd[@]}" exec -T postgres \
  pg_restore --exit-on-error --no-owner --no-privileges \
  -U "${POSTGRES_USER}" -d "${NEW_DB}" < "${DUMP_FILE}"

# The backup may come from an older release, whose schema this version's API cannot use.
echo "==> Yedeğin şeması bu sürüme getiriliyor..."
COMPOSE_FILE="${COMPOSE_FILE}" ENV_FILE="${ENV_FILE}" \
  bash "${SCRIPT_DIR}/migrate-db.sh" --kullanilmayan-kopya "${NEW_DB}"

# Stopped before the safety backup, so that it holds everything up to the restore.
echo "==> farabi-api durduruluyor..."
API_STOPPED=true
"${compose_cmd[@]}" stop farabi-api >/dev/null

if [[ "${SAFETY_BACKUP}" == "true" ]]; then
  echo "==> Mevcut veritabanının güvenlik yedeği alınıyor..."
  if ! COMPOSE_FILE="${COMPOSE_FILE}" ENV_FILE="${ENV_FILE}" \
    bash "${SCRIPT_DIR}/backup-db.sh" --etiket geri-yukleme-oncesi </dev/null; then
    echo "HATA: Güvenlik yedeği alınamadığı için geri yükleme durduruldu. Önce boş disk alanını kontrol edin." >&2
    echo "Mevcut veritabanı yedeklenemeyecek kadar bozuksa komutu --guvenlik-yedegi-alma ile yeniden çalıştırın." >&2
    exit 1
  fi
fi

echo "==> Geri yüklenen veritabanı kullanıma alınıyor..."
admin_psql -c "SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname = '${POSTGRES_DB}';" >/dev/null
# One -c is one transaction: both databases are renamed, or neither.
admin_psql -c "ALTER DATABASE \"${POSTGRES_DB}\" RENAME TO \"${OLD_DB}\"; ALTER DATABASE \"${NEW_DB}\" RENAME TO \"${POSTGRES_DB}\";"
REPLACED=true

if [[ "${SAFETY_BACKUP}" == "true" ]]; then
  admin_psql -c "DROP DATABASE \"${OLD_DB}\" WITH (FORCE);" ||
    echo "UYARI: Eski veritabanı silinemedi ve disk alanı kaplıyor: ${OLD_DB}" >&2
else
  echo "Eski veritabanı şu adla saklandı: ${OLD_DB}"
fi

echo "Geri yükleme başarıyla tamamlandı: ${DUMP_FILE}"
echo "Şimdi yeni bir yedek alın: bash scripts/ops/backup-db.sh"
