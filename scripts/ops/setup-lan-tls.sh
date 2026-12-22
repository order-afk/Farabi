#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
TLS_DIR="${TLS_DIR:-${REPO_ROOT}/docker/tls}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.lan}"
TLS_PORT="${FARABI_TLS_PORT:-8443}"
FORCE_REGEN=false
LAN_IP=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --ip)
      if [[ $# -lt 2 || -z "${2:-}" ]]; then
        echo "HATA: --ip parametresi bir IP adresi gerektirir." >&2
        exit 1
      fi
      LAN_IP="$2"
      shift 2
      ;;
    --force)
      FORCE_REGEN=true
      shift
      ;;
    -h|--help)
      echo "Kullanım: bash scripts/ops/setup-lan-tls.sh [--ip <LAN_IP>] [--force]"
      echo "  --ip <LAN_IP>  Sertifika SAN listesine eklenecek yerel ağ IP adresi."
      echo "  --force        Mevcut yerel CA ve sunucu sertifikasını yeniden üretir."
      exit 0
      ;;
    *)
      echo "HATA: Bilinmeyen parametre: $1" >&2
      exit 1
      ;;
  esac
done

if ! command -v openssl >/dev/null 2>&1; then
  echo "HATA: Yerel TLS sertifikası üretmek için openssl gereklidir (sudo apt-get install -y openssl)." >&2
  exit 1
fi

if [[ -z "${LAN_IP}" ]]; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
fi
if [[ -z "${LAN_IP}" ]]; then
  LAN_IP="127.0.0.1"
fi

if [[ -f "${ENV_FILE}" ]]; then
  ENV_TLS_PORT="$(awk -F= '/^FARABI_TLS_PORT=/{print $2; exit}' "${ENV_FILE}" || true)"
  if [[ -n "${ENV_TLS_PORT}" ]]; then
    TLS_PORT="${ENV_TLS_PORT}"
  fi
fi

mkdir -p "${TLS_DIR}"
chmod 700 "${TLS_DIR}"

CA_KEY="${TLS_DIR}/farabi-lan-ca.key"
CA_CRT="${TLS_DIR}/farabi-lan-ca.crt"
CA_SRL="${TLS_DIR}/farabi-lan-ca.srl"
SERVER_KEY="${TLS_DIR}/farabi-lan.key"
SERVER_CSR="${TLS_DIR}/farabi-lan.csr"
SERVER_CRT="${TLS_DIR}/farabi-lan.crt"

# 1. Local School Root CA (10 years) with explicit X.509 v3 CA extensions for Android/Chromium
if [[ "${FORCE_REGEN}" == "true" || ! -f "${CA_KEY}" || ! -f "${CA_CRT}" ]]; then
  echo "==> Yerel Okul Kök Sertifika Otoritesi (CA) oluşturuluyor..."
  CA_EXT_FILE="$(mktemp)"
  cat > "${CA_EXT_FILE}" <<'EOF'
[req]
distinguished_name = req_distinguished_name
x509_extensions = v3_ca
prompt = no

[req_distinguished_name]
CN = FARABI Yerel Okul CA
O = FARABI

[v3_ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
EOF
  (
    umask 077
    openssl genrsa -out "${CA_KEY}" 2048 >/dev/null 2>&1
  )
  chmod 600 "${CA_KEY}"
  openssl req -x509 -new -nodes -key "${CA_KEY}" -sha256 -days 3650 \
    -config "${CA_EXT_FILE}" -extensions v3_ca \
    -out "${CA_CRT}" >/dev/null 2>&1
  rm -f "${CA_EXT_FILE}"
  chmod 644 "${CA_CRT}"
else
  echo "==> Mevcut Yerel Okul CA korundu: ${CA_CRT}"
fi

# 2. Check whether server cert needs generation or renewal (missing, --force, or LAN IP changed)
NEED_SERVER_CERT=false
if [[ "${FORCE_REGEN}" == "true" || ! -f "${SERVER_KEY}" || ! -f "${SERVER_CRT}" ]]; then
  NEED_SERVER_CERT=true
else
  CURRENT_SAN="$(openssl x509 -in "${SERVER_CRT}" -noout -ext subjectAltName 2>/dev/null || true)"
  if ! grep -Fq "IP Address:${LAN_IP}" <<<"${CURRENT_SAN}"; then
    echo "==> Sunucu IP adresi değişmiş (${LAN_IP}); sunucu sertifikası yenileniyor..."
    NEED_SERVER_CERT=true
  fi
fi

if [[ "${NEED_SERVER_CERT}" == "true" ]]; then
  echo "==> Yerel LAN sunucu sertifikası oluşturuluyor (SAN: IP:${LAN_IP}, IP:127.0.0.1, DNS:localhost)..."
  EXT_FILE="$(mktemp)"
  trap 'rm -f "${EXT_FILE}" "${SERVER_CSR}"' EXIT
  cat > "${EXT_FILE}" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:${LAN_IP},IP:127.0.0.1,DNS:localhost
EOF

  (
    umask 077
    openssl genrsa -out "${SERVER_KEY}" 2048 >/dev/null 2>&1
  )
  chmod 600 "${SERVER_KEY}"

  openssl req -new -key "${SERVER_KEY}" \
    -subj "/CN=${LAN_IP}/O=FARABI" \
    -out "${SERVER_CSR}" >/dev/null 2>&1

  openssl x509 -req -in "${SERVER_CSR}" \
    -CA "${CA_CRT}" -CAkey "${CA_KEY}" -CAcreateserial -CAserial "${CA_SRL}" \
    -out "${SERVER_CRT}" -days 825 -sha256 -extfile "${EXT_FILE}" >/dev/null 2>&1
  chmod 644 "${SERVER_CRT}"
  rm -f "${EXT_FILE}" "${SERVER_CSR}"
  trap - EXIT
else
  echo "==> Mevcut sunucu sertifikası güncel (${LAN_IP}): ${SERVER_CRT}"
fi

# 3. Idempotently update .env.lan if present: HTTPS origins and Secure session cookies
# Sets KEY=VALUE once, in place of the first active line for KEY; later duplicates would win
# over it and are dropped. Comments and all other lines stay as they are.
set_env_value() {
  local key="$1" value="$2" tmp_file
  tmp_file="$(mktemp)"
  KEY="${key}" VALUE="${value}" awk '
    $0 ~ "^[ \t]*(export[ \t]+)?" ENVIRON["KEY"] "[ \t]*=" {
      if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"]
      done = 1
      next
    }
    { print }
    END { if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"] }
  ' "${ENV_FILE}" > "${tmp_file}"
  if cmp -s "${tmp_file}" "${ENV_FILE}"; then
    rm -f "${tmp_file}"
    return 0
  fi
  chmod 600 "${tmp_file}"
  mv "${tmp_file}" "${ENV_FILE}"
}

append_cors_origin() {
  local origin="$1" line
  line="$(awk '/^CORS_ORIGINS=/{sub(/^CORS_ORIGINS=/,""); print; exit}' "${ENV_FILE}")"
  if [[ ",${line}," != *",${origin},"* ]]; then
    set_env_value CORS_ORIGINS "${line:+${line},}${origin}"
  fi
}

if [[ -f "${ENV_FILE}" ]]; then
  append_cors_origin "https://${LAN_IP}:${TLS_PORT}"
  append_cors_origin "https://localhost:${TLS_PORT}"
  echo "==> .env.lan içindeki CORS_ORIGINS HTTPS adresleri için güncellendi."
  set_env_value COOKIE_SECURE true
  echo "==> .env.lan içinde COOKIE_SECURE=true: oturum çerezleri yalnızca HTTPS üzerinden gönderilir."
else
  echo "UYARI: ${ENV_FILE} bulunamadı; COOKIE_SECURE=true ayarlanamadı. Kurulumu setup-pardus.sh --with-tls ile tamamlayın." >&2
fi

echo ""
echo "Yerel LAN TLS sertifikaları hazır."
echo "HTTPS erişim adresi : https://${LAN_IP}:${TLS_PORT}"
echo "Kök CA sertifikası  : ${CA_CRT}"
echo "Sonraki adımlar:"
echo "  1) Güvenlik duvarı: sudo ufw allow ${TLS_PORT}/tcp"
echo "  2) Mobil/tablet cihazlarda kamera için ${CA_CRT} dosyasını güvenilir sertifika olarak yükleyin."
echo "  3) Docker ile başlatmak için: bash scripts/ops/setup-pardus.sh --with-tls"
