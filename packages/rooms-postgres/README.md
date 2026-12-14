# `@agentplat/rooms-postgres`

PostgreSQL persistence for the public AgentPlat Agent Room framework. It
implements the `RoomRepository` and `RoomRepositoryTransaction` contracts from
`@agentplat/rooms` and stores room state plus its durable domain events in one
database transaction.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/rooms-postgres@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

## Configure and migrate

The pool accepts an explicit `connectionString`. With no options it uses
`DATABASE_URL` when present, otherwise `pg`'s standard `PGHOST`, `PGPORT`,
`PGDATABASE`, `PGUSER`, and `PGPASSWORD` environment variables.

The adapter defaults to `public` for compatibility. For a shared cluster,
allocate one schema per application and pass the same schema to migrations and
the repository. Every object is fully qualified, so the adapter does not rely
on a mutable `search_path`.

```ts
import {
  createPostgresPool,
  PostgresAgentDefinitionRegistryStore,
  PostgresRoomHandoffStore,
  PostgresAgentRoomCoordinationStore,
  PostgresAgentRoomPlanStore,
  PostgresHumanContributionStore,
  PostgresKnowledgeBundleStore,
  PostgresRoomParticipantMembershipStore,
  PostgresRoomExecutionSessionStore,
  PostgresRoomRepository,
  runMigrations,
} from "@agentplat/rooms-postgres";

const pool = createPostgresPool();
await runMigrations(pool, {
  schema: "agentplat_orders",
  createSchema: false, // Prefer a DBA-created, role-owned schema.
});

const repository = new PostgresRoomRepository(pool, {
  schema: "agentplat_orders",
});
// Inject repository into RoomService.

const executionSessions = new PostgresRoomExecutionSessionStore(pool, {
  schema: "agentplat_orders",
});

const agentDefinitions = new PostgresAgentDefinitionRegistryStore(pool, {
  schema: "agentplat_orders",
});

const handoffs = new PostgresRoomHandoffStore(pool, {
  schema: "agentplat_orders",
});

const coordination = new PostgresAgentRoomCoordinationStore(pool, {
  schema: "agentplat_orders",
});

const humanContributions = new PostgresHumanContributionStore(pool, {
  schema: "agentplat_orders",
});

const knowledge = new PostgresKnowledgeBundleStore(pool, {
  schema: "agentplat_orders",
});

const plans = new PostgresAgentRoomPlanStore(pool, {
  schema: "agentplat_orders",
});

const memberships = new PostgresRoomParticipantMembershipStore(pool, {
  schema: "agentplat_orders",
});

await pool.end();
```

After building the package, migrations can also be run from the workspace:

```sh
pnpm --filter @agentplat/rooms-postgres migrate
```

Set `AGENTPLAT_DB_SCHEMA` in the migration task. Migrations are serialized with
a schema/application advisory lock and recorded with version plus checksum in
`<schema>._agentplat_migrations`. Editing an applied migration is rejected.

`migrate:down` removes every Agent Room table. It rolls back only the observed
top version and requires `AGENTPLAT_MIGRATE_DOWN_VERSION`, the exact
`AGENTPLAT_MIGRATE_DOWN_CONFIRM` value returned by `rollbackConfirmation`, and
`AGENTPLAT_ALLOW_DATA_LOSS=true`. Use it only after a tested backup/restore;
prefer a forward fix in production.

The packaged SQL uses the explicit `__AGENTPLAT_SCHEMA__` token. Use the
package runner to render it, or replace it with a quoted identifier when a
separate migration orchestrator owns execution.

Use `pnpm --filter @agentplat/rooms-postgres migrate:check [capability ...]` after
applying the main and selected optional migrations. Application startup can call
`checkRoomPostgresMigrationReadiness(pool, { schema, capabilities })` and gate
worker startup on `ready`. The check uses read-only queries and reports version
zero for any missing ledger. Checksum drift rejects the check.

For the generated migration inventory, capability names, rollout order and
rollback boundary, see the [Agent Room PostgreSQL migration guide](../../docs/agent-rooms-postgres-migration.md).

## Transaction model

Every service mutation runs through `repository.transaction(tenantId, work)`.
The adapter uses a dedicated client and `BEGIN` / `COMMIT` / `ROLLBACK`; state
changes and `appendEvent` calls therefore succeed or fail together. Durable
events are ordered by a database-generated sequence. Publishing to an
in-process or external event bus happens after the service transaction commits.

All reads and writes include `tenant_id`, and every relationship uses a
tenant-qualified foreign key. A transaction is bound to one tenant and rejects
attempted cross-tenant access before querying PostgreSQL. This adapter does not
enable PostgreSQL row-level security; the API/authentication adapter remains
responsible for supplying a trusted tenant identity.

Artifact versions cannot be updated or deleted, and events are append-only.
Rooms are archived rather than physically deleted so their history remains
available.

### Operational projection progress

Apply migration `021_operational_projection_progress` before starting the
updated projectors. It backfills a Room scope catalog, serializes outbox
sequence allocation within each Room until commit, and indexes materialized
plan references. Other Rooms can write during that transaction. Gaps in the
outbox sequence are valid.

Construct `PostgresAgentRoomOperationalEventStore` and
`PostgresAgentRoomProjectionCheckpointStore` with the same pool and schema to
enable durable pending-scope discovery. Each page schedules the oldest waiting
scopes first and rotates them to the back. The projector attempts the rest of
the page when a scope fails and reports those failures together.

The new checkpoint keys rebuild progress from retained operational events.
Legacy checkpoints remain available for rollback. Plan reconciliation and
Handoff coordination reuse their current state and stable work identities
during the replay.

For SSL verification, RDS IAM authentication, Secrets Manager, CI migration
tasks, pool budgets and multi-app tenancy, see the repository
[AWS BYOI guide](../../docs/bring-your-own-postgres-aws.md).

## Integration tests

The test suite is opt-in to avoid touching an arbitrary developer database.
Point the standard `PG*` variables at a disposable database and set
`AGENTPLAT_POSTGRES_TEST=1`, then run:

```sh
pnpm --filter @agentplat/rooms-postgres test
```

The integration test applies and rolls back the migration and verifies tenant
isolation, aggregate hydration, transactional rollback, immutable artifact
versions, and append-only events.

## Agent governance configuration (source preview)

Migration 013 adds transactional governance heads and immutable operation history.
`PostgresAgentGovernanceStoreV1(pool, { schema })` implements the Rooms governance
store port. Changes use revision CAS and commit the head plus result journal in
one transaction. Explicit rollback confirmation can target migration 013;
rolling it back removes governance data and requires explicit data-loss consent.

See [governance configuration](../../docs/agent-governance/configuration.md).
Purpose execution remains disabled; this adapter persists suspended configuration.

## Inception persistence (source preview)

Migration 014 adds immutable intake and assessments with a separate CAS head.
`PostgresAgentInceptionStoreV1` checks the governance fence in the same transaction
as each write; use the same schema as the governance adapter. Explicit rollback confirmation can target 014. No evaluation result authorizes execution.
See [inception usage](../../docs/agent-governance/inceptions.md).

## Attention signal persistence (source preview)

Migration 015 adds the immutable attention catalog and bounded stream state.
`PostgresAttentionSignalStoreV1` commits observations and pending wakeups together
under governance fencing and stream CAS. Explicit rollback confirmation can target 015. See [signal bounds and recovery](../../docs/agent-governance/signals.md).

## Governed execution persistence (source preview)

Migration 016 adds activation statuses, immutable limit/task bindings, budget totals
and effect receipts. `PostgresAgentExecutionStoreV1` serializes budget admission
with governance updates. Explicit rollback confirmation can target 016, and rollback
refuses activation history that earlier suspended-only code cannot interpret.
See [execution recovery](../../docs/agent-governance/execution.md).

## Qualified purpose mission persistence (source preview)

Migration 017 adds mission envelopes, immutable revision history and plan ownership.
`PostgresPurposeMissionStoreV1` shares the governance serialization boundary with
`PostgresAgentExecutionStoreV1` so canceled/stale mission work cannot be admitted.
Migration 017 rollback refuses purpose activation history. Current rollback confirmation
targets 018, which refuses existing governed origins.
See [mission recovery](../../docs/agent-governance/missions.md).

See [governed continuity](../../docs/agent-governance/continuity.md) for objective 8: ancestry budgets, mixed-mode Handoffs, model replacement and qualified evolution receipts.

## Room Planner source preview

Migration 019 adds CAS Room Planner state, revision history and workflow result receipts.
`PostgresRoomPlannerStore` and `PostgresRoomPlannerCallResults` perform no constructor I/O.
Apply migrations through the existing ledger. See [Room Planner](../../docs/planner/README.md)
for budget, recovery, retention and source-distribution boundaries.

Migration 020 adds optional conversation references to messages/tasks, same-Room
foreign keys, direct recipients and keyset pagination indexes. Run it explicitly
before native thread operations. Historical rows retain their original shape;
legacy writes do not require the new columns. Removing 020 loses conversation
links and requires the existing explicit destructive rollback procedure. See
[native conversations](../../docs/planner/conversations.md).

## Versioned memory (opt-in source profile)

`PostgresMemoryRevisionStoreV1` persists immutable memory revisions/audit and their
CAS head atomically. Initialize explicitly with `runMemoryRevisionMigrations`;
this uses a separate ledger and does not advance the legacy Room migration head.
See [integration, retention and rollback boundaries](../../docs/architecture/persistent-agent-learning-implementation.md).

## Incremental evidence and reviewed follow-up source APIs

`PostgresIncrementalEvidenceStoreV1` uses indexed events/receipts and atomic
source checkpoints. `PostgresRoomSituationStoreV1` and
`PostgresMemoryProposalStoreV1` share a revision journal while accepted memories
remain in `PostgresMemoryRevisionStoreV1`. Constructors perform no I/O.
Run `runIncrementalEvidenceMigrations` and `runRoomFollowupMigrations` explicitly;
their ledgers do not change the base Room migration head or the memory ledger.
See [scope, recovery, retention and consumer verification](../../docs/planner/incremental-followup.md).
### Planner operations (opt-in source increment)

`PostgresSharedBudgetStoreV1` serializes shared account admissions/settlements;
`PostgresScheduledFollowupStoreV1` stores dated intents and delivery receipts.
Initialize explicitly with `runPlannerOperationsMigrations`; inspect with
`getPlannerOperationsMigrationStatus`. The independent ledger coexists with
Room 020, workflow and follow-up/memory ledgers. Destructive rollback requires
`plannerOperationsRollbackConfirmation` and explicit data-loss authorization.
See [shared budgets and notices](../../docs/planner/shared-budgets-and-notices.md)
for authority, recovery and adapter requirements. Constructors perform no I/O.

### Actor-private conversation ledger (source preview)

`runRoomConversationMigrations(pool, { schema, createSchema })` installs the
independent `@agentplat/rooms-postgres/actor-conversations` V1 ledger;
`getRoomConversationMigrationStatus` inspects it. `PostgresRoomConversationStore`
implements the trusted CAS persistence port for `ActorRoomConversations`.
Existing Room migrations and transcripts are unchanged. Import only legacy
conversation groups with verified human ownership through the explicit backfill
API. See [integration and migration](../../docs/rooms/actor-private-conversations.md).

## Discover pending Planner Rooms

Workers with a `PostgresRoomPlannerStore` can call
`listPending({ after, limit, now })` to discover candidate Rooms in bounded pages.
Use a limit from 1 to 1,000 and use each page's last scope as the next cursor.
Process each page before taking the next one, then restart from the beginning
after reaching the end. A Room that becomes eligible behind the cursor can join
the next sweep. Supply the same clock as the Planner when using a custom clock.

Discovery returns candidates for event handling, active objectives, recovery,
initiative checks and due notices. It can include candidates blocked by a
reservation, authorization or an earlier notice in their destination queue.
Calling `runOnce` rechecks the current state and authority. The cursor provides
ordered traversal and workers can sweep concurrently. Use a trusted worker
because discovery spans tenants. The existing `list()` method remains available
for listing configured Rooms.

The Planner stores failed notification attempts in `deliveryRetry`. Inspect
undelivered notices' failure count, failure stage and next attempt time through
the authorized Planner state read. The delay starts at one second and doubles
up to 256 seconds. Later notices for the same destination wait, while a returned
delivery or authorization error lets the pass continue. The default destination
is the native thread or the Room timeline. Hosts that route differently can
supply a stable `notificationRecipientKey` shared by their worker replicas.
Delivery adapters must deduplicate retries and concurrent attempts by Room
scope and notification ID.
