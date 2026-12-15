#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${MODEL_FILE:?Absolute path to the pinned GGUF required}"
: "${ROOMS_TEST_IMAGE:?Local Rooms API image required}"
[[ "$MODEL_FILE" = /* && -f "$MODEL_FILE" ]]
[[ "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" = unix://* ]]
[[ -z "${DOCKER_HOST:-}" ]]
node --input-type=module -e '
  import { createHash } from "node:crypto";
  import { createReadStream } from "node:fs";
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(process.env.MODEL_FILE)) hash.update(chunk);
  if (hash.digest("hex") !== "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db") throw Error("Unexpected model digest");
'
rehearsal_nonce() { node -e 'console.log(require("node:crypto").randomBytes(16).toString("hex"))'; }
project="apqual-$(rehearsal_nonce)"
read -r REHEARSAL_PASSWORD < <(rehearsal_nonce)
read -r REHEARSAL_MODEL_KEY < <(rehearsal_nonce)
export REHEARSAL_PASSWORD REHEARSAL_MODEL_KEY
rehearsal_compose() { docker compose --env-file /dev/null -p "$project" -f isolated.compose.yaml "$@"; }
probe_rehearsal() { rehearsal_compose exec -T api node --input-type=module - "$1" < isolated-probe.mjs; }
wait_model() {
  for attempt in {1..60}; do
    if rehearsal_compose exec -T api node -e 'fetch("http://model:8080/health",{signal:AbortSignal.timeout(2000)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'; then return; fi
    sleep 1
  done
  echo "Model did not become ready" >&2
  return 1
}
assert_isolated() {
  test "$(docker network inspect "${project}_default" --format '{{.Internal}}')" = true
  for service in api model postgres; do
    local id
    id="$(rehearsal_compose ps -q "$service")"
    test "$(docker inspect --format '{{len .NetworkSettings.Networks}}' "$id")" = 1
    test "$(docker inspect --format '{{range $name, $net := .NetworkSettings.Networks}}{{$name}}{{end}}' "$id")" = "${project}_default"
    test "$(docker inspect --format '{{len .HostConfig.PortBindings}}' "$id")" = 0
  done
}
trap 'rehearsal_compose down --volumes' EXIT
rehearsal_compose up -d --wait postgres
rehearsal_compose run --rm --no-deps migrate
rehearsal_compose up -d model
rehearsal_compose up -d --wait api
assert_isolated
wait_model
probe_rehearsal start
rehearsal_compose stop model
probe_rehearsal outage
read -r REHEARSAL_MODEL_KEY < <(rehearsal_nonce)
rehearsal_compose up -d --force-recreate model
wait_model
# The old application credential must stop working at rotation.
rehearsal_compose exec -T api node -e 'fetch("http://model:8080/v1/models",{headers:{Authorization:"Bearer "+process.env.PROPOSAL_API_KEY},signal:AbortSignal.timeout(5000)}).then(r=>process.exit(r.status===401?0:1))'
rehearsal_compose up -d --force-recreate --wait api
assert_isolated
probe_rehearsal recover
api_id="$(rehearsal_compose ps -q api)"
rehearsal_compose stop api
test "$(docker inspect --format '{{.State.ExitCode}}' "$api_id")" = 0
echo "Isolated recovery, credential rotation and graceful shutdown passed."
