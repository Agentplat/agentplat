# Agent Room PostgreSQL migration guide

This guide covers upgrades from the original Agent Room schema to the complete
operational schema. Migrations are additive and must be applied in order by
`@agentplat/rooms-postgres`.

## Migration inventory

<!-- BEGIN GENERATED MIGRATION INVENTORY -->

The main Room ledger is `@agentplat/rooms-postgres`.

| Version | Migration |
| --- | --- |
| 001 | `001_agent_rooms` |
| 002 | `002_room_execution_sessions` |
| 003 | `003_agent_definition_registry` |
| 004 | `004_room_handoffs` |
| 005 | `005_room_coordination` |
| 006 | `006_human_contributions` |
| 007 | `007_knowledge_bundles` |
| 008 | `008_room_plans` |
| 009 | `009_participant_membership` |
| 010 | `010_operational_outbox` |
| 011 | `011_projection_checkpoints` |
| 012 | `012_approval_expiry_and_event_payload` |
| 013 | `013_agent_governance` |
| 014 | `014_agent_inceptions` |
| 015 | `015_attention_signals` |
| 016 | `016_agent_execution` |
| 017 | `017_purpose_missions` |
| 018 | `018_agent_continuity` |
| 019 | `019_room_planner` |
| 020 | `020_room_conversations` |
| 021 | `021_operational_projection_progress` |

### Opt-in migration ledgers

| Capability | Application ID | Version | Migration |
| --- | --- | --- | --- |
| `actor-conversations` | `@agentplat/rooms-postgres/actor-conversations` | 1 | `actor_private_room_conversations_v1` |
| `memory-revisions` | `@agentplat/room-memory-revisions` | 1 | `memory-revisions/001_memory_revisions` |
| `planner-operations` | `@agentplat/planner-operations` | 1 | `planner-operations/001_planner_operations` |
| `incremental-evidence` | `@agentplat/incremental-evidence` | 1 | `incremental-evidence/001_incremental_evidence` |
| `room-followup` | `@agentplat/room-followup` | 1 | `room-followup/001_room_followup` |

<!-- END GENERATED MIGRATION INVENTORY -->

The inventory is generated from the package migration registry. After changing
the registry, build `@agentplat/rooms-postgres` and run
`node packages/rooms-postgres/scripts/migration-guide.mjs --write` from the
repository root. The package tests compare the generated inventory with this
guide in CI.

## Before upgrading

1. Take and restore-test a database backup.
2. Stop application processes that can run an older schema-dependent worker.
3. Build or install one coordinated AgentPlat package version; do not mix
   versions of `@agentplat/rooms`, `@agentplat/rooms-api` and
   `@agentplat/rooms-postgres`.
4. Use the same explicit schema for the migration runner and every store.
5. Run `pnpm --filter @agentplat/rooms-postgres migrate:status` against the target
   schema to inspect the applied and pending versions. Resolve checksum drift
   before proceeding.

## Apply

```sh
export AGENTPLAT_DB_SCHEMA=agentplat_rooms
pnpm --filter @agentplat/rooms-postgres migrate
pnpm --filter @agentplat/rooms-postgres migrate:status
```

The runner serializes migration with a schema/application advisory lock. A
failed migration transaction does not advance the recorded schema version.
Re-running `migrate` is the supported recovery path after correcting the
underlying failure.

For an existing database at 018, the main runner applies 019 (Room Planner) and
then 020 (native Room conversations). A database on the 1.10.0 Room schema
already has 020. The main runner verifies its recorded checksums and has no
pending migrations. Use the same schema for each enabled capability's migration
runner and workers.

## Check before starting workers

Run the read-only check after applying migrations and before starting workers.
Supply only the capability names your deployment uses. With no capability
arguments, the check verifies the main Room ledger.

```sh
pnpm --filter @agentplat/rooms-postgres migrate:check actor-conversations memory-revisions
```

Apply optional ledgers explicitly using their package runners:

- `actor-conversations` uses `runRoomConversationMigrations`.
- `memory-revisions` uses `runMemoryRevisionMigrations`.
- `planner-operations` uses `runPlannerOperationsMigrations`.
- `incremental-evidence` uses `runIncrementalEvidenceMigrations`.
- `room-followup` uses `runRoomFollowupMigrations`.

The check reports the current, available and pending versions and the verified
SHA-256 checksums recorded for applied migrations. A missing application ledger
reports current version zero. Exit code 0 means every selected ledger is ready.
Pending migrations, checksum drift and database errors cause a nonzero exit.
For application startup, call `checkRoomPostgresMigrationReadiness(pool,
{ schema, capabilities })` and start workers only when `ready` is true.
Run the check after migration activity has finished.

## Application rollout

1. Deploy the coordinated package version after its main Room ledger and the
   optional ledgers used by the deployment pass the readiness check.
2. Start only one worker cohort for each coordination scope during the rollout;
   revision fencing still prevents stale workers from committing.
3. Confirm that new messages produce both a Room domain event and coordination
   state in the same transaction.
4. Confirm operational stream growth and projection checkpoint advancement.
5. Run the reference end-to-end and restart-recovery scenarios against a
   disposable database before promoting the deployment.

## Rollback and compatibility

Prefer a forward fix. Down migrations are destructive and the CLI requires the
observed version, the exact confirmation string and explicit data-loss opt-in.
Restore from the tested backup if an application rollback requires state that a
down migration would remove.

Older application versions do not understand the new operational projections.
Do not run an older worker concurrently with a new worker merely because the
base Room tables remain readable. Database state stays authoritative; Temporal,
SSE clients and external work-management systems are not rollback sources.

## Migration 018 — governed continuity

Adds current parent/child consent links and immutable operation receipts. Execution
locks involved governance accounts in agent-ID order and reserves ancestor budgets
atomically; native Handoff state is read under a shared row lock. Reconciliation
refunds recorded accounts even after revocation. Rollback refuses any governed
origin, because removing ancestry would discard enforcement state. See
[continuity](agent-governance/continuity.md) for host wiring and bounded support.
