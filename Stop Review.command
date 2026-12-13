#!/bin/bash
set -eu
cd -- "$(dirname -- "$0")"
export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
if [ -f private/review.env ]; then
  docker compose --project-name saradha-client-review --env-file private/review.env -f compose.review.yaml down
fi
printf '%s\n' 'Review stopped. Its test data is retained for next time.'
