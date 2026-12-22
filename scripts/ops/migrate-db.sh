#!/usr/bin/env bash
# Applies the pending database/migrations/*.sql in one transaction: either all of them or none.
# Called by setup-pardus.sh and restore-db.sh.
#
# Before it changes a database that is in use, it stops farabi-api and takes a backup. When something
# fails, it starts the old API again. When it succeeds, starting the API is left to the caller.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.lan.yml}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.lan}"

# A copy that nobody uses yet (restore-db.sh) needs no backup and no stopped API.
UNUSED_COPY=""
if [[ "${1:-}" == "--kullanilmayan-kopya" && -n "${2:-}" ]]; then
  UNUSED_COPY="$2"
elif [[ $# -gt 0 ]]; then
  echo "HATA: Bilinmeyen parametre: $1" >&2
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

POSTGRES_USER="${POSTGRES_USER:-farabi}"
TARGET_DB="${UNUSED_COPY:-${POSTGRES_DB:-farabi}}"

compose_cmd=(docker compose)
if [[ -n "${COMPOSE_PROJECT_NAME:-}" ]]; then
  compose_cmd+=(-p "${COMPOSE_PROJECT_NAME}")
fi
compose_cmd+=(-f "${COMPOSE_FILE}" --env-file "${ENV_FILE}")

run_psql() {
  "${compose_cmd[@]}" exec -T postgres \
    psql -X -q -U "${POSTGRES_USER}" -d "${TARGET_DB}" -v ON_ERROR_STOP=1 "$@"
}

table_exists() {
  [[ "$(run_psql -At -c "SELECT to_regclass('public.$1') IS NOT NULL;" </dev/null)" == "t" ]]
}

shopt -s nullglob
mapfile -t MIGRATIONS < <(LC_ALL=C printf '%s\n' "${REPO_ROOT}"/database/migrations/*.sql | LC_ALL=C sort)
shopt -u nullglob
if [[ ! -f "${MIGRATIONS[0]:-}" ]]; then
  echo "HATA: database/migrations/*.sql altında geçiş dosyası bulunamadı." >&2
  exit 1
fi

HAS_DATA=false
if table_exists schools; then
  HAS_DATA=true
fi
APPLIED=""
if table_exists schema_migrations; then
  APPLIED="$(run_psql -At -c "SELECT filename FROM public.schema_migrations;" </dev/null)"
fi
# The first releases did not record what they applied.
BASELINE=""
if [[ -z "${APPLIED}" && "${HAS_DATA}" == "true" ]]; then
  BASELINE="0000_init_farabi.sql"
  APPLIED="${BASELINE}"
fi

PENDING=()
for migration in "${MIGRATIONS[@]}"; do
  if ! grep -qxF "$(basename "${migration}")" <<<"${APPLIED}"; then
    PENDING+=("${migration}")
  fi
done
if [[ ${#PENDING[@]} -eq 0 ]]; then
  echo "  -> Tüm veritabanı geçişleri zaten uygulanmış."
  exit 0
fi

for migration in "${PENDING[@]}"; do
  if grep -qiE '^[[:space:]]*(BEGIN|COMMIT|ROLLBACK|START[[:space:]]+TRANSACTION)[[:space:]]*;' "${migration}"; then
    echo "HATA: $(basename "${migration}") kendi işlemini (transaction) yönetiyor; güvenle uygulanamaz." >&2
    exit 1
  fi
done

API_STOPPED=false
finish() {
  local code=$?
  if [[ ${code} -ne 0 ]]; then
    echo "HATA: Şema geçişi uygulanmadı; veritabanı değiştirilmedi." >&2
    if [[ "${API_STOPPED}" == "true" ]]; then
      echo "==> Önceki FARABİ sürümü yeniden başlatılıyor..." >&2
      "${compose_cmd[@]}" start farabi-api >/dev/null 2>&1 ||
        echo "UYARI: farabi-api başlatılamadı." >&2
    fi
  fi
}
trap finish EXIT

if [[ "${HAS_DATA}" == "true" && -z "${UNUSED_COPY}" ]]; then
  # Stopped first, so that the backup holds everything up to the upgrade.
  API_STOPPED=true
  "${compose_cmd[@]}" stop farabi-api
  COMPOSE_FILE="${COMPOSE_FILE}" ENV_FILE="${ENV_FILE}" \
    bash "${SCRIPT_DIR}/backup-db.sh" --etiket yukseltme-oncesi </dev/null
fi

# COMMIT is written out, rather than left to "psql --single-transaction", which would also commit
# when this output is cut short.
print_migrations() {
  echo "SET client_min_messages = warning;"
  echo "BEGIN;"
  echo "CREATE TABLE IF NOT EXISTS public.schema_migrations (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );"
  if [[ -n "${BASELINE}" ]]; then
    echo "INSERT INTO public.schema_migrations (filename) VALUES ('${BASELINE}');"
  fi
  local migration name
  for migration in "${PENDING[@]}"; do
    name="$(basename "${migration}")"
    printf '%s\n' "\\echo '  -> Uygulanıyor: ${name}'"
    cat "${migration}" || return 1
    printf '\n%s\n' "INSERT INTO public.schema_migrations (filename) VALUES ('${name}');"
  done
  echo "COMMIT;"
}

print_migrations | run_psql
echo "  -> ${#PENDING[@]} yeni veritabanı geçişi başarıyla uygulandı."
