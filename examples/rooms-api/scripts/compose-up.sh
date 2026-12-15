#!/usr/bin/env sh
set -eu

cd "$(dirname "$0")/.."
if [ ! -e .env ]; then
  (set -C; cat .env.example > .env)
fi

if docker compose up --build -d --wait --wait-timeout "${ROOMS_WAIT_SECONDS:-120}"; then
  printf '%s\n' 'Rooms API is healthy.'
  docker compose ps api
else
  compose_exit=$?
  docker compose ps --all >&2 || true
  docker compose logs --no-color --tail=80 postgres migrate api >&2 || true
  exit "$compose_exit"
fi
