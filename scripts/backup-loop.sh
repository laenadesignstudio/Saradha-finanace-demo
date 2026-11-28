#!/bin/sh
set -eu
umask 077
mkdir -p /backups
while true; do
  saradha_backup="/backups/saradha-$(date -u +%Y%m%dT%H%M%SZ).dump"
  if pg_dump --format=custom --no-owner --no-acl --file="${saradha_backup}.partial"; then
    mv "${saradha_backup}.partial" "$saradha_backup"
    printf 'Database backup completed at %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  else
    rm -f "${saradha_backup}.partial"
    printf '%s\n' 'Database backup failed. Review the database connection.' >&2
  fi
  find /backups -type f \( -name 'saradha-*.dump' -o -name 'saradha-manual-*' \) -mmin +10080 -delete
  sleep 3600
done
