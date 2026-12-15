# `@agentplat/workflows-postgres`

PostgreSQL durability for Governed Durable Workflows V1. The package persists
immutable task/process definitions, revisioned process and task runs,
idempotent operations, signals, transition events and delayed outcomes.

## Installation

```sh
npm install --save-exact @agentplat/workflows-postgres@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

`PostgresWorkflowStoreV1` implements the same `WorkflowStoreV1` contract as the
in-memory reference. `PostgresTaskOutcomeStoreV1` implements the browser-safe
outcome port from `@agentplat/workflows/outcomes`.

```ts
import {
  PostgresTaskOutcomeStoreV1,
  PostgresWorkflowStoreV1,
  runMigrations,
} from "@agentplat/workflows-postgres";

await runMigrations(pool);
const workflows = new PostgresWorkflowStoreV1(pool);
const outcomes = new PostgresTaskOutcomeStoreV1(pool);
```

Repository construction performs no I/O. The host owns the pool, schema,
authentication, backups and migration execution. Rollback is destructive and
requires the package confirmation plus an explicitly verified external backup.

Migration 002 indexes operation admission by tenant and process run. It
preserves existing workflow data, and its rollback removes the index.
Upgrade workflow writers together so they use the same operation admission
and signal snapshot checks. The adapter releases its database transactions
before resolving gates or running task executors.

PostgreSQL provides durable CAS and identity constraints, not an exactly-once
external-effect guarantee. Effect sinks must atomically enforce the supplied
task idempotency identity or fence.
