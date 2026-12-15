# Draft protocol for independent comparative pilots

**Status: proposed.** Cohort slots A, B and C are open to three independent
volunteer teams. Two or more external teams can supply independent
replications if they consent to collection and release. Record affiliation,
eligibility, consent, data rights, proposed baseline and publication terms
before each pilot starts. Publish the number of unfilled slots, withdrawals
and objections under the agreed disclosure rules. Each team reviews its
own report before public release.

## Common task and baseline

Use a proposal workflow with supplied sources, draft version 1, a revision
request, and approval of version 2. Bind the approval to an exact revision.
Interrupt the worker after persisting the draft or effect receipt and before
acknowledgement. Restart, replay the original operation identity and check
the approved version, final state, resumed work and receipt count.
Use the team's previous process as the operational baseline and the same
frozen synthetic inputs for comparative system checks. Prepare both arms
before assigning cases, randomize or counterbalance execution order, and
report cases per arm, failures and missing measurements.

For a framework comparison, run AgentPlat, LangGraph and Mastra against the
same task, versioned artifacts, authorization semantics, interruption point
and acceptance check. Freeze exact package versions, lockfiles, persistence
adapter, model and tool configuration, budgets and fixtures before recording
outcomes. Have an experienced user of each framework review the adapter and
record objections. The AgentPlat reference is the [proposal with recovery](../getting-started/recover-agent-coordination.md).
A [local comparison](../../experiments/framework-review/README.md) now supplies three version-locked adapters, deterministic review steps and two interruption scenarios. Independent adapter feedback, pilot baselines and external replications are pending.

## Measurements and acceptance

Keep one record per eligible case with arm, outcome (accepted, rejected,
abandoned, failed), case stratum, wall-clock time, human review and rescue
minutes, revisits, retried attempts, rework minutes, incorrect acceptance,
incident and recovery details. Record retry, resumed execution and confirmed
effect counts separately. Compare end-to-end time, total expense and cost
per accepted case, including failed and abandoned work. Reconcile the
[calculator](../../experiments/accepted-task-cost/README.md) with independent
cost totals. Keep integration hours, evaluation costs and ongoing operating
costs visible in the report. Record exclusions with reasons and the number
of affected cases. Use anonymous team labels and suppress details that could
identify contributors under the publication agreement.

## Selection and incremental utility

- Use a direct turn for independent tasks with immediate results. Use a
  session when context must carry through multiple turns. Try AgentPlat
  Planner when exact-version review, durable continuity or resumable
  coordination is a task requirement. Compare all eligible routes with a
  common rubric. Evaluate normal, revision and interrupted cases separately.
- The break-even test is the value of avoided rework and incident handling
  minus the extra coordination, integration and operating cost per accepted
  case. With a USD 0.60 coordination premium and a USD 30/hour loaded rate,
  the illustrative threshold is 1.2 minutes of avoided work. Set the cost and
  outcome thresholds before measuring. Treat an arm that misses a mandatory
  approval or recovery gate as ineligible irrespective of cost.
- Trial AgentPlat Agent Mesh against the same workflow with a simpler
  transport across one controlled cross-process interruption and a no-fault
  control. Compare recovery time, intervention, replay, duplicate effects
  and cost. Require a pre-agreed reduction in outage or rescue cost that
  exceeds the added cost before enabling Mesh for that workload.
- Trial AgentPlat Agent Morphogenesis against a durable workflow with explicit
  operator-approved reassignment. Pair team succession, an authority change
  during work and a wrong demand forecast with no-change controls. Preserve
  the same policy and approval gates. Measure blocked minutes, operator
  interventions, coordination cost and stale-authority denials. Retain the
  simpler option when the measured benefit fails the registered threshold.
  The [bounded prior comparison](agent-morphogenesis-paper-v1.0-public-summary.md)
  is the starting point for this proposed design.

## Organizational load and recovery draft

Compare three independent organizations at equal total demand with a balanced
33/33/34 split and a hot-organization 80/15/5 split. Include tenant-scoped
artifact search, exact-version approval, an open SSE event stream per active
client and a deliberately long-running job. Register arrival rates, backlog
cap, maximum connections, fixture size and a stop criterion. A suggested
local smoke has 20 mixed submissions, then backlog drain, then 20 submissions
after restarting one worker. A qualification separately uses calibrated
ramp, saturation, sustained load and recovery phases with identical offered
demand across implementations.

Capture enqueue, admission, completion and event-observation times with
monotonic clocks. Report p50, p95 and p99 by organization, operation and phase,
with raw count, errors, timeouts, backlog age, SSE event lag, memory high-water
and cost per completed operation. For the action admission store, separately
measure host queue delay, database transaction duration and serialized lock
wait. Compare retained receipt bytes at multiple volumes. A partitioned store
must pass exact reconciliation of charges, holds, refunds and remaining
balances against the serial reference, including exact duplicate retries,
unknown effects, worker interruption and later settlement. The [local contention diagnostic](../../experiments/action-admission-contention/README.md)
measures reservation latency, serialized admission delay and record size, with
replay and refund checks across synthetic organizations. The current
[admission store](../action-control/integration.md#operations-and-evidence)
defines the correctness baseline. The mixed collaboration workload awaits a separate driver and measured run.

## Release of results

Separate the local process-recovery benchmark from distributed qualification.
A distributed Agent Morphogenesis qualification follows the
[staging protocol](agent-morphogenesis-beta1-staging-qualification-v1.md)
with its own authorization, three domains, 1,000 executions, eight concurrent
missions and restore evidence. Publish version, commit, environment, corpus
digest, actual concurrency, exclusions and restoration checks with each
result. The published signed baseline has the scope recorded in its own
[readiness bundle](agent-morphogenesis-beta1-readiness-v2/README.md).
