#!/bin/bash
set -eu
saradha_target=${1:-"$(cd -- "$(dirname -- "$0")" && pwd)"}
bash "$saradha_target/scripts/configure-twilio.sh" "$saradha_target" disable
