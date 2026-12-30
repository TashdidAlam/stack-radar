#!/usr/bin/env bash
# One run of the public link: reads the websites and writes out/data.json. The data of the run
# before comes from state/radar.dump and goes back there.
set -euo pipefail
cd "$(dirname "$0")/../.."
compose=(docker compose -p "${PROJECT:-radar-public}" -f docker-compose.yml -f .github/scripts/publish.compose.yml)
db() { "${compose[@]}" exec -T db "$@"; }

# Text from websites can reach the log, and a line that starts with "::" is a command to
# GitHub. Commands are switched off while the containers write (stop-commands).
token=$(openssl rand -hex 16)
finish() {
  "${compose[@]}" down --volumes >/dev/null 2>&1 || true
  echo "::$token::"
}
trap finish EXIT
echo "::stop-commands::$token"

mkdir -p state out
"${compose[@]}" build --quiet fetcher matcher api
"${compose[@]}" up --detach --wait db
if [[ -f state/radar.dump ]]; then
  # All or nothing: a dump that doesn't fit any more means an empty start.
  db pg_restore --username radar --dbname radar --no-owner --no-privileges --single-transaction \
    <state/radar.dump || echo "The data of the run before could not be read: this run starts empty."
fi
"${compose[@]}" run --rm -T fetcher python -m fetcher --once
"${compose[@]}" run --rm -T matcher python -m matcher --once --minutes "${MINUTES:-8}"
"${compose[@]}" run --rm -T api python -m api.export >out/data.json
db pg_dump --username radar --format=custom radar >state/radar.dump
ls -l out/data.json state/radar.dump
