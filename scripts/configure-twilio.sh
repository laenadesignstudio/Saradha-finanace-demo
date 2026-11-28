#!/bin/bash
set -eu
umask 077
saradha_target=${1:-"$HOME/Desktop/saradha-finance"}
saradha_action=${2:-enable}
[ -t 0 ] || { printf '%s\n' 'Run this interactively in your Mac Terminal.' >&2; exit 1; }
[ -f "$saradha_target/.env" ] && [ -f "$saradha_target/compose.yaml" ] && [ -f "$saradha_target/server/twilio.js" ] || { printf '%s\n' 'Apply the SMS trial update to the existing installation first.' >&2; exit 1; }
cd -- "$saradha_target"
command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 || { printf '%s\n' 'Open Docker Desktop and wait for Engine running.' >&2; exit 1; }
saradha_override=$(mktemp .saradha-sms-XXXXXXXX)
saradha_secret=''
trap 'rm -f "$saradha_override"; if [ -n "$saradha_secret" ]; then rm -f "$saradha_secret"; fi' EXIT
cat > "$saradha_override" <<'YAML'
# Saradha SMS trial managed override v1
services:
  app:
    env_file:
      - ./private/twilio.env
YAML
if [ -f compose.override.yml ] || { [ -f compose.override.yaml ] && ! cmp -s compose.override.yaml "$saradha_override"; }; then
  printf '%s\n' 'An existing Compose override needs to be merged manually. No configuration was changed. Share only its structure with credentials removed.' >&2
  exit 1
fi
if [ "$saradha_action" != enable ] && [ "$saradha_action" != disable ]; then printf '%s\n' 'Choose enable or disable.' >&2; exit 1; fi
if [ "$saradha_action" = enable ]; then
  printf '%s\n' 'Use your NEW rotated Auth Token. It will not appear while you type.' 'This local trial allows only your test number and reserves at most 10 sends per Indian calendar day. Twilio may charge or deduct trial units for sends.'
  # Bash 3.2 ships on macOS. Use portable case/length checks, not inline regex parsing.
  # Normalize surrounding clipboard whitespace; keep all other invalid content rejected.
  saradha_trim() { LC_ALL=C tr '\302\240' '  ' | LC_ALL=C sed 's/^[[:space:]]*//;s/[[:space:]]*$//'; }
  saradha_hex() {
    [ "${#1}" -eq "$2" ] || return 1
    case "$1" in *[!0123456789abcdefABCDEF]*) return 1;; esac
  }
  IFS= read -r -p 'Twilio Account SID (starts AC): ' saradha_account
  saradha_account=$(printf '%s' "$saradha_account" | saradha_trim)
  case "$saradha_account" in AC*) saradha_hex "${saradha_account#AC}" 32 || { printf '%s\n' 'Invalid Account SID: use AC followed by exactly 32 hexadecimal characters. Nothing was saved.' >&2; exit 1; };;
    *) printf '%s\n' 'Invalid Account SID: it must start with AC. Nothing was saved.' >&2; exit 1;; esac
  IFS= read -r -p 'Twilio Verify Service SID (starts VA): ' saradha_service
  saradha_service=$(printf '%s' "$saradha_service" | saradha_trim)
  case "$saradha_service" in VA*) saradha_hex "${saradha_service#VA}" 32 || { printf '%s\n' 'Invalid Verify Service SID: use VA followed by exactly 32 hexadecimal characters. Nothing was saved.' >&2; exit 1; };;
    *) printf '%s\n' 'Invalid Verify Service SID: it must start with VA. Nothing was saved.' >&2; exit 1;; esac
  IFS= read -r -p 'Twilio-verified test mobile (include +91): ' saradha_phone
  saradha_phone=$(printf '%s' "$saradha_phone" | saradha_trim)
  case "$saradha_phone" in +91[6789]*)
    saradha_digits=${saradha_phone#+}
    case "$saradha_digits" in *[!0123456789]*) printf '%s\n' 'Invalid test mobile: use +91 followed by 10 digits, without spaces. Nothing was saved.' >&2; exit 1;; esac
    [ "${#saradha_digits}" -eq 12 ] || { printf '%s\n' 'Invalid test mobile: use +91 followed by 10 digits. Nothing was saved.' >&2; exit 1; };;
    *) printf '%s\n' 'Invalid test mobile: use +91 and an Indian mobile beginning 6, 7, 8 or 9. Nothing was saved.' >&2; exit 1;; esac
  IFS= read -r -s -p 'New Twilio Auth Token (hidden): ' saradha_token
  printf '\n'
  saradha_token=$(printf '%s' "$saradha_token" | saradha_trim)
  saradha_hex "$saradha_token" 32 || { printf 'Invalid Auth Token: expected 32 hexadecimal characters; received %s characters. Value remains hidden. Nothing was saved.\n' "${#saradha_token}" >&2; unset saradha_token; exit 1; }

fi
mkdir -p private
chmod 700 private
saradha_secret=$(mktemp private/twilio-XXXXXXXX)
if [ "$saradha_action" = enable ]; then
  {
    printf '%s\n' 'SMS_PROVIDER=twilio' 'TWILIO_DAILY_LIMIT=10'
    printf 'TWILIO_ACCOUNT_SID=%s\nTWILIO_VERIFY_SERVICE_SID=%s\nTWILIO_ALLOWED_PHONES=%s\nTWILIO_AUTH_TOKEN=%s\n' "$saradha_account" "$saradha_service" "$saradha_phone" "$saradha_token"
  } > "$saradha_secret"
  unset saradha_token
else printf '%s\n' 'SMS_PROVIDER=local' > "$saradha_secret"; fi
chmod 600 "$saradha_secret"
mv "$saradha_secret" private/twilio.env
saradha_secret=''
cp "$saradha_override" compose.override.yaml
chmod 600 compose.override.yaml
docker compose config --quiet
if ! docker compose up -d --no-deps --force-recreate --wait --wait-timeout 240 app; then
  printf '%s\n' 'SMS settings were saved but app startup failed. Keep the error output. No SMS was sent by setup; use Disable SMS OTP.command to return to the sample mode.' >&2
  exit 1
fi
if [ "$saradha_action" = enable ]; then
  printf '%s\n' 'SMS trial enabled. No SMS was sent by setup.' 'Register the same test number in Customers if needed, then open Customer sign-in at http://localhost:8080/user/login/.' 'The website sends SMS only when you request an OTP. Trial recipient restrictions still apply. Do not share private/twilio.env or docker compose config output.'
else printf '%s\n' 'SMS trial disabled. Local sample OTP mode restored; previous SMS challenges cannot be used.'; fi
