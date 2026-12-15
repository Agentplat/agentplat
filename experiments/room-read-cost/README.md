# Room task read cost

Executed local PostgreSQL diagnostic, 2026-12-15. The question is whether a
default task can read less history while preserving the input and persisted
outcome. The baseline disables the optional task claim and run lookup methods
on the same adapter. The comparison uses both methods. Each variant uses a
new schema, the same fixed application clock, deterministic IDs, a synthetic
writer and a startup hook. The database clock measures the lock probe.

## Reproduce

Build from the workspace root. Use a disposable PostgreSQL 16 database with
schema creation rights. The runner creates and drops its own random schemas.
It uses the standard PostgreSQL environment variables. Unset DATABASE_URL if
using PGHOST. No model calls or external effects are required.

```sh
corepack pnpm --filter @agentplat/rooms-postgres... build
AGENTPLAT_POSTGRES_TEST=1 node experiments/room-read-cost/measure.mjs
AGENTPLAT_POSTGRES_TEST=1 node --test packages/rooms-postgres/tests/{room-reads,room-planner,tenant-reuse}.test.mjs
```

## Results

Source baseline f66bd171 with the diagnostic added, Node 24.20.0 and
PostgreSQL 16.11 over a local Unix socket. Each history size adds that many
events and that many artifact versions. One warmup precedes 21 sequential
tasks per variant. Each column reports its own nearest-rank p95. JSON bytes
are the UTF-8 serialization of each SELECT result array from transactions,
computed after timing. They are a proxy for data volume, not wire bytes.

| Added history | Read path | SELECTs | Rows | JSON bytes | Task ms |
| ---: | --- | ---: | ---: | ---: | ---: |
| 0 | Full | 60 | 853 | 642859 | 11.28 |
| 0 | Projected | 18 | 54 | 18441 | 2.31 |
| 1000 | Full | 60 | 8853 | 2261777 | 22.60 |
| 1000 | Projected | 18 | 54 | 18445 | 3.27 |
| 10000 | Full | 60 | 80853 | 16986307 | 152.52 |
| 10000 | Projected | 18 | 54 | 18448 | 2.69 |

A separate task per variant waits on a deliberately held Room lock. The
observer samples PostgreSQL waitstart through pg_locks and confirms the
blocking backend before releasing the lock after at least 20 ms. Observed
waits at the three sizes were 22.34, 21.71 and 21.01 ms for full reads and
21.73, 21.39 and 21.56 ms for projections. These are single observations of
the imposed delay. They cannot establish natural contention or a latency SLA.

Every paired run compared model inputs, task records, results, context
snapshots and runs. The companion tests check approval and dependency denials,
failures and recovery. One connection was reused across two tenants with
identical Room and message identifiers after a rollback, in both shared and
separate schemas. This exercises application scoping. Row-level database
policies, multi-node contention, custom context builders and production
throughput remain outside the measurement.

## Planner contention

Two workers walked pending Rooms one at a time. All six busy Rooms processed
one new event per round for five rounds, and the delivery backlog drained.
Three local runs observed 10, 9 and 10 failed compare-and-set writes per 30
completed operations. The count includes conflicting transitions and delivery
acknowledgements. Scheduling changes this ratio, so the test asserts progress
and delivery instead of a fixed number of conflicts. See also the independent
[history reconstruction diagnostic](../planner-history/README.md).

[Back to experiments](../README.md)
