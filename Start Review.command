#!/bin/bash
set -eu
umask 077
cd -- "$(dirname -- "$0")"
export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
command -v docker >/dev/null 2>&1 || { printf '%s\n' 'Install Docker Desktop first.'; exit 1; }
docker info >/dev/null 2>&1 || { printf '%s\n' 'Open Docker Desktop and wait for Engine running, then try again.'; exit 1; }
docker compose version >/dev/null 2>&1 || { printf '%s\n' 'Docker Compose is required. Update Docker Desktop.'; exit 1; }
mkdir -p private
if [ ! -f private/review.env ]; then
  command -v openssl >/dev/null 2>&1 || { printf '%s\n' 'OpenSSL is required to create review secrets.'; exit 1; }
  review_temp=$(mktemp private/review.env.XXXXXXXX)
  trap 'rm -f "$review_temp"' EXIT
  {
    printf 'REVIEW_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    printf 'REVIEW_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)"
    printf 'REVIEW_SETUP_KEY=%s\n' "$(openssl rand -hex 32)"
  } > "$review_temp"
  mv "$review_temp" private/review.env
fi
printf '%s\n' 'Starting the isolated customer-login review at http://127.0.0.1:8081 ...' 'The first build needs internet access and can take a few minutes.'
docker compose --project-name saradha-client-review --env-file private/review.env -f compose.review.yaml up -d --build --wait --wait-timeout 300
docker compose --project-name saradha-client-review --env-file private/review.env -f compose.review.yaml exec -T app node scripts/seed-review.js
printf '\n%s\n' 'Open http://127.0.0.1:8081' 'Sample admin: review.admin / ReviewAdmin-2027!' 'Sample employee: review.employee / ReviewStaff-2027!' 'Sample customer: SF20271 / ReviewCustomer-2027!' 'Sample accounts work only in this isolated review. Your original installation stays separate.'
if command -v open >/dev/null 2>&1; then open http://127.0.0.1:8081; fi
