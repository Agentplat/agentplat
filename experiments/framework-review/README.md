# Recover a versioned purchase review across three frameworks

**Status** — executed, synthetic, local, 2026-12-15. Two runs on one macOS
arm64 machine with Node 24.20.0 and PostgreSQL 16.11. This study tests three
specific integrations. No models, paid APIs, real purchases or human decisions
were involved. Independent adapter reviews and third-party replications are
pending.

## Decision and workload

Which implementation can recover an approval tied to the second draft after
a worker exits? Each trial starts with a synthetic request for a cap of USD 800.
The reviewer requests a change to USD 500. A revision-bound approval authorizes
a local receipt. The effect is a database insert, with no external payment.

| Implementation | PostgreSQL state | Who implements the decision |
| --- | --- | --- |
| [AgentPlat](agentplat.mjs) 1.12.0 | Room repository with participants, versioned artifacts, approvals and events | RoomService resolves a versioned approval for a human participant with explicit permission. |
| [LangGraph](langgraph.mjs) 1.8.1 | PostgresSaver 1.2.0 with synchronous durability and a thread per trial | Two graph nodes interrupt and accept resume commands. The application stores the review history in graph state. |
| [Mastra](mastra.mjs) 1.89.0 | PostgresStore 1.40.1 with a workflow run per trial | Two workflow steps suspend and resume using a typed application-defined review state. |

The [shared host](contract.mjs) binds the synthetic reviewer, revision and
content hash. It rejects a stale revision, a different reviewer and the wrong
digest before submission. These negative checks test the host. They do not
establish native authorization behavior for each engine. The shared destination
uses a unique operation ID and checks the digest on replay. One committed row
under retries depends on that destination contract.

Each engine has its own database in a fresh, socket-only cluster. We measure
three cases. A normal revision includes a deliberate duplicate delivery.
An exit after saving the revised draft requires a new process to reload it
and accept the approval. An exit after committing the receipt requires a new
process to read the completed decision and replay the original operation.
The worker exits with code 77 at the selected boundary. The caller verifies
the exit status, reconstructed versions and decisions, insert counts and the
final set of receipt IDs and digests in PostgreSQL.

## Reproduce

Use a non-root local account with Node 24, npm and PostgreSQL server and
client binaries on PATH. Run from this directory outside any parent npm
workspace. Dependency installation needs registry access. The experiment
creates a temporary data directory, disables TCP for the test database,
supplies its own connection settings, and stops the cluster on exit.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
node measure.mjs --smoke > /tmp/review-smoke.json
node measure.mjs > /tmp/review-first.json
npm ci --ignore-scripts --no-audit --no-fund
node measure.mjs > /tmp/review-second.json
node summarize.mjs /tmp/review-first.json /tmp/review-second.json
```

The smoke test exercises every combination once after warmup. It is excluded
from the measured sample. Each full run rotates the scenario order and balances
all six permutations of the three engines over 18 rounds. A warmup for each
combination precedes these rounds. Each application process starts fresh even
after warmup. A failure stops the run with a nonzero exit and an incomplete
report of the cases already finished. Preserve failed reports separately.

## Local observations

All 324 measured trials (108 per engine) passed with one receipt per trial.
The 216 interrupted trials each used a new worker on recovery. Both complete
runs are retained, with no measured failures or exclusions. Medians below
pool 36 samples per cell across the [first](results/round-1.json) and
[second](results/round-2.json) runs. The second followed a clean locked install.

| Scenario | Implementation | Work ms | Process total ms | Node CPU ms | Peak MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| Revision | AgentPlat | 25.13 | 87.39 | 21.34 | 64.7 |
| Revision | LangGraph | 24.65 | 224.73 | 24.15 | 176.5 |
| Revision | Mastra | 28.45 | 337.81 | 38.23 | 215.9 |
| Draft exit | AgentPlat | 34.39 | 161.20 | 27.77 | 62.7 |
| Draft exit | LangGraph | 38.28 | 441.05 | 36.45 | 176.3 |
| Draft exit | Mastra | 46.28 | 671.11 | 67.84 | 216.7 |
| Receipt exit | AgentPlat | 30.98 | 158.56 | 25.20 | 63.7 |
| Receipt exit | LangGraph | 27.98 | 427.51 | 29.93 | 176.5 |
| Receipt exit | Mastra | 37.41 | 661.74 | 60.31 | 216.6 |

Work time sums the measured phases after imports, adapter setup and a
connection probe. It includes application checks and database round trips.
Process total sums child launch to exit for one or two processes. It excludes
the initial migrations. CPU is Node process CPU during work and excludes
PostgreSQL. Peak is the larger process high-water RSS for a trial, including
initialization. The experiment does not measure throughput in a resident
server. Treat small differences as descriptive.

AgentPlat had the shortest process totals in this local fixture. LangGraph
had the shortest work medians for an uninterrupted revision and receipt
replay. AgentPlat had the shortest work median for draft recovery. Startup
and imports affect the process totals substantially. The engines persist
different internal histories and perform different validation. None of
these results establishes a general ranking or a production cost advantage.

## Limits and review

A real host must authenticate the reviewer and define an idempotent
destination. The experiment covers two precise exit points. It does not cover
concurrent edits, arbitrary mid-write crashes, uncertain remote effects,
model quality, human time, integration hours or operating prices. The
[paired cost calculator](../accepted-task-cost/README.md) requires separate
reconciled cost records. The files include hashes of the measured source
and lockfile. The summary checks structure, source identity and totals,
without claiming cryptographic certification of the measurements.

Before expanding the claim, ask a practitioner of each framework to review
the adapter, publish objections and rerun the same workload with independent
operators. See the [pilot protocol](../../docs/research/comparative-pilot-protocol.md)
and [experiment index](../README.md).
