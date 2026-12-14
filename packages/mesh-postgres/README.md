# `@agentplat/mesh-postgres`

Optional PostgreSQL durability for Agentplat Mesh. It stores a tenant- and
instance-scoped inbox, current strict snapshot, append-only hash-chained journal
and at-least-once outbox.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/mesh-postgres@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

```ts
import {
  PostgresMeshDurableRepository,
  createPostgresPool,
  runMigrations,
} from "@agentplat/mesh-postgres";

const pool = createPostgresPool({ connectionString: process.env.DATABASE_URL });
await runMigrations(pool, { schema: "agentplat", createSchema: true });

const repository = new PostgresMeshDurableRepository(pool, {
  schema: "agentplat",
});
```

Import and construction do not connect, migrate or start workers. Migrations
are explicit and destructive rollback requires the exact confirmation returned
by `rollbackConfirmation`, the expected version, `allowDataLoss: true`, a
verified external backup and an explicit decision for any Beta-only rows.

Migration 2 is additive. It records the durable wrapper version, envelope
format/wire version/canonical bytes, snapshot content format/schema and journal
version without guessing legacy snapshot content. `getCompatibilityStatus`
returns counts only. Applications migrate opaque Alpha snapshots through
`backfillLegacySnapshots` with an explicit deterministic codec in bounded,
resumable batches. `getRollbackReadiness` reports whether retained Beta rows
can be read by the preceding Alpha reader, including v1 envelopes, typed snapshots and
schema-2 journal entries that cannot be represented by that reader.

Migration 3 is also additive. It adds an opt-in planning/recovery stream whose
scope binds the exact tenant, policy domain, mission intent revision and digest,
selection-policy digest, peer and peer instance. The stream stores a strictly
validated `PlanningReducerSnapshotV1`, closed recovery high-waters and one
hash-chained event per compare-and-swap commit.

`PostgresPlanningRecoveryDurableRepositoryV1` never treats a planning record as
execution authority. Assignment epochs must advance exactly once and rotate the
fencing token; replay, revocation, budget, logical-time, plan and fragment
high-waters cannot decrease. A snapshot may initialize an empty stream, while a
non-empty stream accepts only its identical snapshot through `restore()`; later
state must arrive through verified commits so the local journal cannot acquire
an unverifiable gap or fork.

Construct recovery state with `createPlanningRecoveryStateV1`, bind it to a real
planning snapshot with `createPlanningRecoveryDurableStateV1`, and then call
`initialize`, `commit`, `read` or `inspectEvents`. The in-memory implementation
uses the same validation and is intended for conformance tests, not as durable
storage.

Migration 4 adds causal outbox dependencies. A transition may publish an
ordered effect chain by setting `dependsOnEffectId` to an earlier effect in the
same atomic commit or to a retained effect from an earlier commit in the same
durable peer scope. PostgreSQL rejects missing or cross-scope predecessors and
will not claim the dependent effect until the predecessor is durably settled
as delivered.

Migration 5 repairs pending or delivering rows left behind by a rejected
ancestor. Stop outbox writers and settlers using previous adapter versions
before applying it. The repair takes a write-conflicting table lock while it
walks the retained dependency chains and records terminal rejections. Rolling
back the migration marker preserves those terminal outcomes.

The pool remains caller-owned. `repository.close()` intentionally does not call
`pool.end()`.

## Delivery semantics

An envelope is acknowledged only after its inbox row commits. Inbox claims use
`FOR UPDATE SKIP LOCKED`, a random token, a monotonically increasing generation
and PostgreSQL time. Snapshot compare-and-swap, journal append,
outbox insert and inbox settlement commit atomically.

Inbox and outbox each select and update a batch in one statement. Each claimed
row receives a distinct token and retains its place in the queue's return order.
The outbox selection uses the existing delivered-predecessor fence.

Outbox delivery is at least once. A worker may retry after the receiver has
already committed, so receivers must use the durable message key and Mesh replay
boundary. Permanently rejecting a predecessor atomically rejects its dependent
chain with `dependency_rejected`; dependents are never delivered out of order
or left as apparently claimable backlog. A transition that references a
predecessor after its rejection fails without publishing the transition.

Before each delivery the standard worker uses
`getOutboxClaimRemainingMs` to sample PostgreSQL time and check the exact worker,
token and generation. The worker subtracts elapsed check time and skips rows
with no remaining budget, leaving them for reclaim. The check adds one indexed
read per candidate and does not renew the lease. Choose batch size and lease
duration to match transport latency. Deliveries that start with time remaining
can still outlast the lease, so receivers need durable deduplication.

Every loaded envelope is passed through the strict protocol parser, every
snapshot digest is recomputed, and every inspected journal entry is recomputed
from its chain document. Database credentials, signing keys and externally
referenced content are not stored by this adapter.
