#!/bin/bash
set -eu
umask 077
cd -- "${1:-$(dirname -- "$0")/..}"
mkdir -p backups
saradha_reservation=$(mktemp backups/saradha-manual-XXXXXXXX)
saradha_backup="${saradha_reservation}.dump"
saradha_partial="${saradha_backup}.partial"
trap 'rm -f "$saradha_reservation" "$saradha_partial"' EXIT
if docker compose exec -T database sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --no-owner --no-acl' > "$saradha_partial"; then
  mv "$saradha_partial" "$saradha_backup"
  printf 'Backup saved to %s\n' "$saradha_backup"
else
  rm -f "$saradha_backup"
  printf '%s\n' 'Database backup failed.' >&2
  exit 1
fi
