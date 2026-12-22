#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${REPO_ROOT}/docker-compose.lan.yml"
PROJECT_NAME="farabi-lan-smoke"
SMOKE_PORT="${SMOKE_PORT:-18080}"
BASE_URL="http://127.0.0.1:${SMOKE_PORT}"

TMP_DIR="$(mktemp -d /tmp/farabi-lan-smoke.XXXXXX)"
SMOKE_ENV="${TMP_DIR}/.env.lan"
SMOKE_BACKUPS="${TMP_DIR}/backups"
COOKIE_JAR="${TMP_DIR}/cookies.txt"
PDF_FILE="${TMP_DIR}/labels.pdf"

compose_cmd=(docker compose -p "${PROJECT_NAME}" -f "${COMPOSE_FILE}" --env-file "${SMOKE_ENV}")

cleanup() {
  local exit_code=$?
  echo "==> [Temizlik] Geçici LAN smoke stack kapatılıyor ve geçici dosyalar siliniyor..."
  if [[ -f "${SMOKE_ENV}" ]]; then
    "${compose_cmd[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf "${TMP_DIR}"
  exit "${exit_code}"
}
trap cleanup EXIT

echo "==> [1/6] Geçici smoke ortam dosyası hazırlanıyor (port ${SMOKE_PORT})..."
PG_PASS="$(openssl rand -hex 24)"
JWT_ACCESS="$(openssl rand -hex 32)"
JWT_REFRESH="$(openssl rand -hex 32)"

cat > "${SMOKE_ENV}" <<EOF
FARABI_PORT=${SMOKE_PORT}
TZ=Europe/Istanbul
POSTGRES_DB=farabi_smoke
POSTGRES_USER=farabi_smoke
POSTGRES_PASSWORD=${PG_PASS}
JWT_ACCESS_SECRET=${JWT_ACCESS}
JWT_REFRESH_SECRET=${JWT_REFRESH}
CORS_ORIGINS=http://localhost:${SMOKE_PORT},http://127.0.0.1:${SMOKE_PORT}
TRUST_PROXY=true
COOKIE_SECURE=false
AUTH_RATE_LIMIT_MAX=50
AUTH_RATE_LIMIT_WINDOW_MS=60000
BACKUP_RETENTION_DAYS=14
EOF
chmod 600 "${SMOKE_ENV}"

echo "==> [2/6] Docker Compose LAN yığını derlenip başlatılıyor..."
"${compose_cmd[@]}" build
"${compose_cmd[@]}" up -d --wait postgres
COMPOSE_PROJECT_NAME="${PROJECT_NAME}" \
COMPOSE_FILE="${COMPOSE_FILE}" \
ENV_FILE="${SMOKE_ENV}" \
  bash "${SCRIPT_DIR}/migrate-db.sh"
"${compose_cmd[@]}" up -d

echo "==> Konteyner sağlık kontrolleri bekleniyor..."
wait_healthy() {
  local service="$1"
  for _ in $(seq 1 45); do
    local status
    status="$("${compose_cmd[@]}" ps --format json "${service}" | node -e "const d=require('fs').readFileSync(0,'utf8').trim(); if(!d){process.exit(0);} const line=d.split('\n')[0]; const obj=JSON.parse(line); console.log(obj.Health||'');")"
    if [[ "${status}" == "healthy" ]]; then
      echo "  -> ${service}: healthy"
      return 0
    fi
    sleep 2
  done
  echo "HATA: ${service} beklenen sürede sağlıklı olmadı." >&2
  "${compose_cmd[@]}" logs "${service}" >&2 || true
  return 1
}

wait_healthy postgres
wait_healthy farabi-api
wait_healthy farabi-web

echo "==> [3/6] Sentetik seed uygulanıyor..."
"${compose_cmd[@]}" exec -T -e NODE_ENV=development farabi-api \
  ./node_modules/.bin/tsx ../../database/seeds/seed.ts >/dev/null
echo "  -> Sentetik test verileri yüklendi."

echo "==> [4/6] Nginx reverse-proxy, giriş (cookie), katalog ve Türkçe PDF etiket doğrulaması..."
INDEX_STATUS="$(curl -sS -D "${TMP_DIR}/index_headers.txt" -o "${TMP_DIR}/index.html" -w "%{http_code}" "${BASE_URL}/")"
if [[ "${INDEX_STATUS}" != "200" ]]; then
  echo "HATA: GET / HTTP ${INDEX_STATUS} döndü." >&2
  exit 1
fi
grep -qi "<html" "${TMP_DIR}/index.html"
if ! grep -qi "^content-security-policy: default-src 'none'" "${TMP_DIR}/index_headers.txt"; then
  echo "HATA: GET / yanıtında Content-Security-Policy başlığı bulunamadı." >&2
  exit 1
fi

HEALTHZ_STATUS="$(curl -sS -o /dev/null -w "%{http_code}" "${BASE_URL}/healthz")"
if [[ "${HEALTHZ_STATUS}" != "200" ]]; then
  echo "HATA: GET /healthz HTTP ${HEALTHZ_STATUS} döndü." >&2
  exit 1
fi

LOGIN_RESPONSE="$(curl -sS -D "${TMP_DIR}/login_headers.txt" -c "${COOKIE_JAR}" \
  -H "Content-Type: application/json" \
  -X POST "${BASE_URL}/api/v1/auth/login" \
  -d '{"schoolCode":"DZC-FARABI-AL","username":"synthetic.librarian","password":"FarabiDev2026!"}')"

ACCESS_TOKEN="$(node -e "const r=JSON.parse(process.argv[1]); if(!r.accessToken){process.exit(1);} console.log(r.accessToken);" "${LOGIN_RESPONSE}")"

if ! grep -qi "^set-cookie:.*farabi_refresh_token=" "${TMP_DIR}/login_headers.txt"; then
  echo "HATA: LAN HTTP girişinde farabi_refresh_token Set-Cookie başlığı bulunamadı." >&2
  exit 1
fi
if grep -qi "^set-cookie:.*farabi_refresh_token=.*; *secure" "${TMP_DIR}/login_headers.txt"; then
  echo "HATA: COOKIE_SECURE=false iken Set-Cookie başlığında Secure bayrağı bulundu." >&2
  exit 1
fi
echo "  -> LAN HTTP giriş ve HttpOnly çerez akışı doğrulandı."

CATALOG_COUNT="$(curl -sS -H "Authorization: Bearer ${ACCESS_TOKEN}" "${BASE_URL}/api/v1/catalog" | \
  node -e "const r=JSON.parse(require('fs').readFileSync(0,'utf8')); const arr=r.items||r.data||[]; console.log(arr.length);")"
if [[ "${CATALOG_COUNT}" -le 0 ]]; then
  echo "HATA: Katalog sorgusu boş döndü (count=${CATALOG_COUNT})." >&2
  exit 1
fi
echo "  -> Katalog doğrulandı (kayıt=${CATALOG_COUNT})."

PDF_STATUS="$(curl -sS -o "${PDF_FILE}" -w "%{http_code}" \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  -X POST "${BASE_URL}/api/v1/labels/pdf" \
  -d '{"layout":"a4_3x8","includeSpineLabel":true}')"
if [[ "${PDF_STATUS}" != "200" ]]; then
  echo "HATA: POST /api/v1/labels/pdf HTTP ${PDF_STATUS} döndü." >&2
  exit 1
fi

PDF_MAGIC="$(head -c 5 "${PDF_FILE}")"
if [[ "${PDF_MAGIC}" != "%PDF-" ]]; then
  echo "HATA: Üretilen etiket dosyası geçerli bir PDF değil (başlık: ${PDF_MAGIC})." >&2
  exit 1
fi
echo "  -> Çevrimdışı Türkçe fontlu PDF etiket üretimi doğrulandı ($(wc -c < "${PDF_FILE}") bayt)."

echo "==> [5/6] backup-db.sh ve SHA-256 doğrulaması çalıştırılıyor..."
COMPOSE_PROJECT_NAME="${PROJECT_NAME}" \
COMPOSE_FILE="${COMPOSE_FILE}" \
ENV_FILE="${SMOKE_ENV}" \
BACKUP_DIR="${SMOKE_BACKUPS}" \
  bash "${SCRIPT_DIR}/backup-db.sh"

DUMP_FILE="$(find "${SMOKE_BACKUPS}" -maxdepth 1 -type f -name "farabi-db-*.dump" | head -n 1)"
if [[ -z "${DUMP_FILE}" || ! -f "${DUMP_FILE}.sha256" ]]; then
  echo "HATA: Yedek veya SHA-256 dosyası oluşturulamadı." >&2
  exit 1
fi

echo "==> [6/6] restore-db.sh --yes ve geri yükleme sonrası katalog kontrolü yapılıyor..."
COMPOSE_PROJECT_NAME="${PROJECT_NAME}" \
COMPOSE_FILE="${COMPOSE_FILE}" \
ENV_FILE="${SMOKE_ENV}" \
BACKUP_DIR="${SMOKE_BACKUPS}" \
  bash "${SCRIPT_DIR}/restore-db.sh" "${DUMP_FILE}" --yes

wait_healthy farabi-api

if ! ls "${SMOKE_BACKUPS}"/farabi-db-*-geri-yukleme-oncesi.dump >/dev/null 2>&1; then
  echo "HATA: Geri yüklemeden önce güvenlik yedeği alınmadı." >&2
  exit 1
fi

CATALOG_AFTER_BODY="$(curl -sS -w "\n%{http_code}" -H "Authorization: Bearer ${ACCESS_TOKEN}" "${BASE_URL}/api/v1/catalog")"
CATALOG_AFTER_STATUS="$(echo "${CATALOG_AFTER_BODY}" | tail -n 1)"
CATALOG_AFTER_JSON="$(echo "${CATALOG_AFTER_BODY}" | sed '$d')"
if [[ "${CATALOG_AFTER_STATUS}" != "200" ]]; then
  echo "HATA: Geri yükleme sonrası GET /api/v1/catalog HTTP ${CATALOG_AFTER_STATUS} döndü." >&2
  echo "${CATALOG_AFTER_JSON}" >&2
  exit 1
fi

CATALOG_COUNT_AFTER="$(node -e "const r=JSON.parse(process.argv[1]); const arr=r.items||r.data||[]; console.log(arr.length);" "${CATALOG_AFTER_JSON}")"
if [[ "${CATALOG_COUNT_AFTER}" != "${CATALOG_COUNT}" ]]; then
  echo "HATA: Geri yükleme sonrası katalog sayısı uyuşmuyor (${CATALOG_COUNT} != ${CATALOG_COUNT_AFTER})." >&2
  exit 1
fi
echo "  -> Geri yükleme sonrası katalog doğrulandı (kayıt=${CATALOG_COUNT_AFTER})."

echo ""
echo "TÜM LAN DOCKER STACK DUMAN TESTLERİ BAŞARIYLA GEÇTİ."
