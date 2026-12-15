# Agent Mesh Beta 1 compatibility operations

Agentplat `0.3.0-beta.1` freezes the first Beta compatibility profile. New
producers write wire v1. Readers retain wire v0 for an explicit compatibility
window, and durable storage records enough metadata to distinguish wrapper,
wire, snapshot-content and database versions.

## Upgrade sequence

1. Back up the Alpha 5 database and verify that the backup can be restored.
2. Deploy Beta readers with v0 and v1 verification enabled.
3. Apply PostgreSQL migration 2 with `runMigrations`. It is additive,
   checksum-bound and advisory-locked.
4. Inspect `getCompatibilityStatus`. Legacy snapshots remain marked as opaque;
   no shape-based inference is performed.
5. Run `backfillLegacySnapshots` with the application-owned codec, a bounded
   batch size and a deterministic target format/schema.
6. Compare scope counts and canonical digests before enabling current-only
   operation.
7. Publish verified Peer Cards advertising supported versions. Select the
   highest authenticated common version and retain the returned high-water.
8. Remove v0 production bootstraps only after every intended peer is confirmed
   on v1. Keeping v0 read compatibility does not enable v0 signing.

The public verification commands are:

```sh
pnpm run verify:mesh-compatibility
pnpm run verify:mesh-postgres-faults
pnpm run verify:mesh-soak -- --messages 9 --repetitions 2
pnpm run benchmark:mesh-adapters
pnpm run verify:pack
```

The PostgreSQL fault, soak and benchmark commands require a caller-provided
test database. They create uniquely named schemas and remove them when the run
finishes.

## Rollback sequence

Prefer an application rollback that leaves additive migration 2 installed.
Configure Beta senders for explicit v0 compatibility before replacing a Beta
worker with Alpha 5. Never rewrite a committed v1 outbox record as v0; drain it
with a Beta worker or reconcile it explicitly.

Before a destructive database down migration:

1. call `getRollbackReadiness`;
2. drain or explicitly account for every v1 inbox/outbox row, typed snapshot
   and schema-2 journal entry;
3. verify an external backup;
4. supply the exact `rollbackConfirmation` string, expected version and
   `allowDataLoss: true`;
5. supply `allowIncompatibleRows: true` only as a recorded data-loss decision.

Published package versions, registry integrity records and annotated Git tags
are immutable. Rollback changes deployment selection; it does not delete or
overwrite release artifacts.

## Evidence interpretation

Compatibility and correctness checks are normative. Benchmark measurements
record their Node, PostgreSQL, operating-system, CPU, memory, sample,
concurrency and percentile context. They are diagnostic measurements for one
candidate and must not be presented as universal service-level objectives.

## Adapter benchmark reproduction

Run against a disposable PostgreSQL database. The smoke command exercises the
same workload sequence with reduced samples and the declared parallelism.

```sh
pnpm run benchmark:mesh-adapters --smoke --output mesh-smoke.json
```

For the standard diagnostic, omit `--smoke`. Supply a new output path for each
run. Local reports give the checkout SHA and record whether the checkout was
dirty, including untracked source. In GitHub Actions the checkout must be clean
and match the CI SHA. The report gives the Mesh package versions, protocol name
and wire versions, benchmark profile digest and sanitized runtime environment.
A dirty report describes a development run based on the named commit.

The report records peak in-flight operations per batch and verifies the
configured concurrency against the measured phase. Cryptographic
operations can overlap through the asynchronous crypto API. Synchronous
parsing and the ordered PostgreSQL snapshot transition run at concurrency one.
The measurement separates warmup from the measured summaries. It reports successful operation
latency in milliseconds, completed batch time in milliseconds and successful
operations per second over measured batches,
including time spent in a failed batch. Operation and batch percentiles use
nearest rank over unrounded durations. Compare like workloads and sample counts.
Even 128 batch samples give a p99 based on the last two observations. Use these
measurements as diagnostics of the observed environment.

A workload failure stops admission, drains in-flight work and writes a partial
report with the workload, phase, sample index and sanitized reason. The process
exits with a failure status. Exercise that path with
`--smoke --inject-failure --output mesh-smoke-failed.json`. The report needs a
writable destination and a process that can finish handling the failure.

For the historical Beta 1 candidate, see the [archived report](beta-1-benchmark-report.json).
For later versions, open CI for the tested commit associated with the version
and retrieve the `mesh-adapter-benchmark-<sha>-<attempt>` run artifact while it
is retained. Compare the artifact's package versions and CI SHA to the release
record. The artifact describes the checkout build exercised by CI.
