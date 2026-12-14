# Action admission contention diagnostic

Build the PostgreSQL Action Control adapter and run with a disposable local
database. Set the standard PostgreSQL connection variables explicitly.

```sh
pnpm --workspace-concurrency=2 --filter '@agentplat/collective-control-postgres...' build
node experiments/action-admission-contention/run.mjs
```

This synthetic diagnostic applies 20 and 80 reservations at concurrency
four to three organizations, comparing equivalent total volume under
balanced and hot-organization schedules. It reports per-organization
reserve latency and elapsed time from transaction submission to the
callback with locked state. The latter includes pool acquisition, database
round trips, lock wait and state validation. Record size is the PostgreSQL
column size observed after reconciliation. Each cell uses a fresh schema
and verifies exact replay, one concurrent refund, unique receipts and
reconciled budget usage.

Set `BENCHMARK_INFRA_USD_PER_HOUR` to calculate modeled infrastructure cost
per reservation from measured reservation wall time. Reconciliation time,
additional infrastructure, human time and operating costs belong in the
[accepted task cost ledger](../accepted-task-cost/README.md). These sample sizes
exercise the diagnostic path. Qualify sustained production load and any
partitioned implementation against separately registered conditions.
