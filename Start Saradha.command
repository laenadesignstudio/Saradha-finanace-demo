#!/bin/bash
set -eu
umask 077
cd -- "$(dirname -- "$0")"
command -v docker >/dev/null 2>&1 || { printf '%s\n' 'Install and open Docker Desktop, then run this file again.'; exit 1; }
docker info >/dev/null 2>&1 || { printf '%s\n' 'Open Docker Desktop and wait for it to start, then try again.'; exit 1; }
docker compose version >/dev/null 2>&1 || { printf '%s\n' 'Docker Compose is required. Update Docker Desktop.'; exit 1; }
if [ ! -f .env ]; then
    command -v openssl >/dev/null 2>&1 || { printf '%s\n' 'OpenSSL is required to generate local secrets.'; exit 1; }
    saradha_environment=$(mktemp .env.XXXXXXXX)
    trap 'rm -f "$saradha_environment"' EXIT
    saradha_password=$(openssl rand -hex 32)
    saradha_setup=$(openssl rand -hex 32)
    {
      printf '%s\n' 'NODE_ENV=development' 'AUTH_MODE=local' 'APP_ORIGIN=http://localhost:8080' 'HOST=127.0.0.1' 'PORT=8080'
      printf 'POSTGRES_PASSWORD=%s\n' "$saradha_password"
      printf 'DATABASE_URL=postgresql://saradha_app:%s@127.0.0.1:5433/saradha_finance\n' "$saradha_password"
      printf 'TOKEN_ENCRYPTION_KEY=%s\nSETUP_KEY=%s\n' "$(openssl rand -hex 32)" "$saradha_setup"
      printf '%s\n' 'DB_SSL=false' 'SUPABASE_URL=' 'SUPABASE_ANON_KEY=' 'SUPABASE_SERVICE_ROLE_KEY='
    } > "$saradha_environment"
    mv "$saradha_environment" .env
    printf '\nYour local installation key is %s\n\n' "$saradha_setup"
fi
mkdir -p backups
docker compose up -d --build --wait --wait-timeout 240
printf '\n%s\n' 'Open http://localhost:8080 to create your administrator.' \
    'The installation key is SETUP_KEY inside the private .env file.' \
    'Use this same folder when restarting so the database and backups stay together.'
if command -v open >/dev/null 2>&1; then open http://localhost:8080; fi
