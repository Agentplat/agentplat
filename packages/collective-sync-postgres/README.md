# `@agentplat/collective-sync-postgres`

Transactional PostgreSQL persistence for `@agentplat/collective-sync`.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/collective-sync-postgres@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

The repository stores append-only causal records, exact point reads,
compare-and-set stream heads, resumable session cursors, receipts, and catch-up
certificates for one exact peer instance. Records and head advancement commit
in the same transaction, so a restart cannot expose a partially imported
frontier.

Run migrations through version 3 before using this version of the adapter.
Migration 003 adds the canonical byte length used to limit record payloads
returned from PostgreSQL. Older records retain their digests and can be read
without a backfill. A record without a stored length is measured in the
repository and occupies its own chunk. Rolling back migration 003 drops the
lengths and requires the same rollback authorization as earlier migrations.

```ts
import {
  PostgresCollectiveSyncRepositoryV1,
  runMigrations,
} from "@agentplat/collective-sync-postgres";

await runMigrations(pool, { schema: "agentplat", createSchema: true });

const repository = new PostgresCollectiveSyncRepositoryV1(pool, {
  schema: "agentplat",
  tenantId: "tenant.1",
  meshId: "mesh.1",
  peerId: "peer.1",
  instanceId: "instance.peer.1",
  policyDomainId: "policy.1",
});
```

The `@agentplat/collective-sync-postgres/checkpoints` subpath provides
`PostgresExecutionCheckpointRepositoryV1`. It stores immutable portable
checkpoint artifacts, signed replica receipts, replication certificates and
certificate-custody acknowledgements in the same peer-instance scope while
remaining independent from causal catch-up sessions.

```ts
import { PostgresExecutionCheckpointRepositoryV1 } from "@agentplat/collective-sync-postgres/checkpoints";

const checkpoints = new PostgresExecutionCheckpointRepositoryV1(pool, {
  schema: "agentplat",
  tenantId: "tenant.1",
  meshId: "mesh.1",
  peerId: "peer.1",
  instanceId: "instance.peer.1",
  policyDomainId: "policy.1",
});
```

Importing the package performs no connection, migration, or filesystem write.
Rollback is destructive and requires the exact confirmation string, an explicit
data-loss acknowledgement, and a verified external backup.
