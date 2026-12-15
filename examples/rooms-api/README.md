# Agent Room API reference application

This is the smallest deployable AgentPlat application: a Hono API backed by
PostgreSQL, the public Room domain service, an in-process event bus, and the
deterministic mock runtime. It makes no external model calls and does not depend on
services operated by AgentPlat or on private code.

Use it as a runnable example, a local development server, or the starting
point for a self-hosted agentic platform. Each infrastructure boundary is
injected in [`src/index.mjs`](./src/index.mjs), so applications can replace the
database, runtime, event publisher, or HTTP authentication without changing
the Room domain.

## Guided proposal and adoption checks

Start with the [persistent collaboration guide](../../docs/getting-started/persistent-collaboration.md)
for two agents, human revision, artifact versions and inspection. `demo:proposal`
uses the existing HTTP API; `demo:recover` interrupts a real worker and checks
successor recovery; `demo:controls` checks explicit action controls against PostgreSQL.
See [component maturity](../../docs/component-maturity.md) for evidence boundaries.

The proposal demo also creates a version-bound advisory review artifact before
the existing human approval. It uses deterministic local rules by default and
does not call an external model. To opt into Jev, set
`PROPOSAL_REVIEWER=jev` and `TYPESAFE_API_KEY`; optionally set
`TYPESAFE_MODEL` to a pinned model identifier. The structured review records the
source artifact version and rubric digest. It never approves the proposal.
Applications can replace `reviewProposal` with their own evaluator while
keeping the Room flow and human approval unchanged. In Jev mode, this example
sends the selected proposal version and review rubric to TypeSafe; configure it
only when that data may be sent to the provider. The demo models a separate
human approval of the review report and of the proposal itself. Jev mode also
requires `TYPESAFE_MAX_SPEND_USD`,
`TYPESAFE_INPUT_PRICE_USD_PER_MILLION_TOKENS`, and
`TYPESAFE_MAX_INPUT_TOKENS_PER_CALL`. The client reserves the configured
worst-case input cost, including retries, before each request.

## Start with Docker

Requirements: Docker Engine with BuildKit and Compose v2 with support for `up --wait`.
Run these commands from the repository root.

```sh
sh examples/rooms-api/scripts/compose-up.sh
```

Compose starts PostgreSQL, waits for it to become healthy, runs the Room
migrations, and then starts the API. PostgreSQL and the API publish host ports
on IPv4 loopback by default. To deliberately use another host interface, set
`POSTGRES_BIND_ADDRESS` or `API_BIND_ADDRESS` in `.env`. The example trusts its
tenant header and is intended for local development.

The runtime image contains the compiled application dependency closure and
migration SQL. Both the API and the one-shot migration run as the `node` user.

Check the API from another terminal:

```sh
curl --fail http://localhost:3000/ready
bash examples/rooms-api/scripts/demo.sh
```

The demo runs the complete vertical slice and prints the resulting Room
projection. It needs `curl` and `jq`. Override its defaults with `API_URL` and
`AGENTPLAT_TENANT_ID`.

The extended deterministic scenario exercises the integrated Agent Room stack
directly against PostgreSQL:

```sh
pnpm scenario
```

It covers a versioned knowledge bundle, published agent revision, routing,
durable coordination, task/run execution, execution session, artifact,
structured human contribution and Work Management delivery.

The restart scenario launches two separate Node.js processes against the same
database. The first persists an in-flight coordination claim with an expired
lease; the second recovers it with the same stable operation ID:

```sh
pnpm scenario:restart
```

The extended recovery worker also covers an expired Room run, an intervention
delivery lease, an accepted Handoff, a pending human contribution and an
abandoned external delivery. Every recovery phase runs in a fresh Node.js
process over the same PostgreSQL state.

Stop the application without deleting data:

```sh
docker compose -f examples/rooms-api/compose.yaml down
```

To delete the local PostgreSQL volume and start from an empty database:

```sh
docker compose -f examples/rooms-api/compose.yaml down --volumes
```

## Run directly on Node.js

Requirements: Node.js 22.13+, the repository-pinned pnpm through Corepack,
and a reachable PostgreSQL instance.
From the repository root:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm run demo:rooms:prepare
```

Then load the local settings and run the migration:

```sh
cd examples/rooms-api
cp .env.example .env
set -a
. ./.env
set +a
corepack pnpm migrate
corepack pnpm start
```

The example manifest uses local `link:` dependencies so a fresh clone runs the
code in this repository. A downstream application should replace those links
with released `@agentplat/*` version ranges.

## Configuration

| Variable       | Default                   | Purpose                                                                                  |
| -------------- | ------------------------- | ---------------------------------------------------------------------------------------- |
| `PORT`         | `3000`                    | HTTP port when running the Node application directly.                                    |
| `HOST`         | `0.0.0.0`                 | HTTP bind address.                                                                       |
| `DATABASE_URL` | unset                     | Optional PostgreSQL connection URL. Store credential-bearing values in a secret manager. |
| `PGHOST`       | PostgreSQL client default | Database hostname when `DATABASE_URL` is unset.                                          |
| `PGPORT`       | `5432`                    | Database port.                                                                           |
| `PGDATABASE`   | operating-system user     | Database name.                                                                           |
| `PGUSER`       | operating-system user     | Database user.                                                                           |
| `PGPASSWORD`   | unset                     | Database password.                                                                       |
| `API_PORT`     | `3000`                    | Host and container API port used by Compose.                                             |
| `POSTGRES_*`   | values in `.env.example`  | Bootstrap settings for the Compose PostgreSQL container.                                 |

The migration command is idempotent. The container uses the standard `PG*`
variables so credentials do not need to be embedded in a URL.

## HTTP API

`GET /health` and `GET /ready` are public. Use `/health` for liveness and
`/ready` for traffic admission. Readiness needs a working PostgreSQL connection,
the expected Room migration ledger, and a successful worker discovery cycle.
It responds with HTTP 503 and a generic status while dependencies are
unavailable. Compose uses readiness for its API health check.

On SIGINT, SIGTERM, or an unexpected worker failure, the process stops
accepting connections and discovering new assignments. It drains active work,
closes remaining HTTP streams after eight seconds and exits unsuccessfully if
shutdown exceeds ten seconds. An unexpected worker failure also exits
unsuccessfully so the supervisor can restart it. Work with an abandoned lease
becomes eligible after the lease expires. See the
[operations runbook](observability/README.md) for optional traces, metrics,
alert drills and recovery procedures.

Room routes require a trusted tenant header.

```http
X-Agentplat-Tenant-Id: acme
```

The header is deliberately simple for local and self-hosted development. It is
not end-user authentication and must not be exposed directly to an untrusted
network. Production applications should pass a verified authenticator to
`createRoomsApp` and derive `tenantId` from their identity provider.

The reference API exposes:

- `POST /rooms` and `GET /rooms`
- `GET /rooms/:roomId` and `PATCH /rooms/:roomId`
- `POST /rooms/:roomId/pause|resume|complete|archive`
- `POST /rooms/:roomId/participants`
- `POST /rooms/:roomId/messages`
- `POST /rooms/:roomId/tasks`
- `POST /rooms/:roomId/tasks/:taskId/run`
- `POST /rooms/:roomId/artifacts`
- `POST /rooms/:roomId/artifacts/:artifactId/versions`
- `POST /rooms/:roomId/approvals`
- `POST /approvals/:approvalId/approve|reject|request-revision`
- `GET /rooms/:roomId/events`

Successful responses use `{ "data": ... }`. Errors use
`{ "error": { "code", "message", "details"? } }`. Tenant identifiers in a
body or query string are ignored; the authenticated/header tenant always wins.

`GET /rooms/:roomId` returns the full aggregate projection: Room, child Rooms,
participants, transcript, tasks, artifacts and immutable versions, approvals,
policies, memory, context snapshots, runs, tool calls, and ordered events.

## Replace an adapter

The assembly in `src/index.mjs` is intentionally explicit:

- Replace `PostgresRoomRepository` with another implementation of the public
  `RoomRepository` interface.
- Register a real provider on `DefaultAgentRuntime` instead of
  `MockAgentProvider`. The Room service remains provider-neutral.
- Replace `InMemoryEventBus` with a durable publisher such as a downstream
  Kafka or NATS adapter. Domain events are already persisted transactionally.
- Pass `auth` to `createRoomsApp` to map verified identities to a
  `TenantContext`.
- Build custom tool, MCP, and memory adapters against the corresponding public
  AgentPlat contracts.

The default policy only allows low-risk local/mock execution. External writes,
privileged actions, and unapproved tools remain denied until an application
adds an explicit Room policy.
