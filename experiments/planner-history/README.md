# Planner history storage

This local PostgreSQL diagnostic compares the existing full-state history
format with a checkpoint every 32 revisions and immutable deltas between
checkpoints. The prototype lives in the measurement runner.

## Workload and method

A deterministic AgentPlat Planner processes 250 synthetic requests for one
Room with no providers. Each request commits an inbox event, a reservation, a
settled decision and a delivery acknowledgement. The runner captures the
initial state and each successful CAS. It writes the same 1,001 revisions to
two temporary PostgreSQL tables with the current history payload and a candidate
payload. Each writes one history row per revision. The candidate stores changed
top-level fields and changed positions in the event, operation, decision and
notification arrays. List lengths and removed fields are explicit.

Restore each baseline revision directly. For the candidate, load the nearest
checkpoint and up to 31 ordered deltas. After reading through the PostgreSQL
driver, compare the whole state, budget accounting and decision order for every
revision.

With a disposable PostgreSQL instance listening on a local Unix socket, run

```sh
corepack pnpm --filter @agentplat/rooms... --workspace-concurrency=2 run build
node experiments/planner-history/measure.mjs "$PLANNER_PG_SOCKET" "$PLANNER_PG_PORT"
```

## One local run

Node 24.20.0 and PostgreSQL 16 on a local Unix socket. All 1,001 equivalence
assertions passed. Logical JSON payload grew from 208 bytes at revision 0 to
18,441, 92,001 and 184,877 bytes at revisions 100, 500 and 1,000. The candidate
used 309, 316 and 317 bytes at those three non-checkpoint revisions. Checkpoint
revisions still write the full state.

| History format         | Total JSON bytes sent | Allocated table, index and TOAST bytes |
| ---------------------- | --------------------: | -------------------------------------: |
| Full snapshots         |            92,308,348 |                              7,700,480 |
| Checkpoints and deltas |             3,404,516 |                              1,105,920 |

| Revisions | Full write p50 ms | Candidate write p50 ms | Full restore p50 ms | Candidate restore p50 ms |
| --------- | ----------------: | ---------------------: | ------------------: | -----------------------: |
| 0–99      |             0.321 |                  0.196 |               0.243 |                    0.322 |
| 450–549   |             0.921 |                  0.204 |               0.575 |                    0.632 |
| 901–1,000 |             1.706 |                  0.356 |               1.079 |                    1.122 |

Timings include encoding and the SQL history insert, or selection and
reconstruction. Each read followed its write in a single local connection.
Temporary tables omit WAL and the production head update, foreign key and
tenant key. The workload covers operation mutations, appended decisions and
acknowledgements with tight budget checks. It does not cover plans, contested
writes, larger evidence payloads or cold recovery. These results establish
bounded equivalence and local history cost for this workload.

## Storage proposal

Changing the payload under the existing history table would break consumers
that read `state` as a full snapshot. Keep that read contract during a staged
migration. Introduce a versioned history table keyed by tenant, Room and
revision, with an explicit payload kind and base revision. Write each history
record in the same transaction as the head CAS. Preserve original full
snapshots and verify a backfill against them by revision, including historical
budget reservations, decisions and evidence. Require contiguous revisions and
fail restoration if a checkpoint or delta is missing. Expose a revision reader
that can return the same logical state from either format. Move readers before
considering whether to retire the old history table. An opt-in cutover should
include concurrent write, interrupted backfill, mixed-version read and rollback
tests, plus WAL, cold-restore and representative plan measurements.
