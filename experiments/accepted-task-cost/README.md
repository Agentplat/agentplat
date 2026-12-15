# Cost per accepted task

```sh
node experiments/accepted-task-cost/calculate.mjs experiments/accepted-task-cost/synthetic.json
```

Use one currency and accounting period. The sample uses integer micro-USD for
raw amounts. For each eligible submitted task, record a single terminal
disposition and the base compute, storage, human review, incremental retry
and operating costs. Allocate shared charges once. Put each expense in one
category. Value review and operator time using documented loaded rates.
Include usage from abandoned, rejected and failed tasks in the numerator.
Divide by the number of distinct accepted tasks. A period with zero accepted
tasks has an undefined cost per accepted task.

For projections, input fixed period costs, average variable costs per submitted
task and the expected acceptance rate in basis points. At the sample rate of
75%, volumes of 100, 1,000 and 10,000 submissions produce illustrative costs
of USD 1.092, 0.444 and 0.3792 per accepted task. Replace assumptions at each
volume if unit costs, case mix or acceptance change with load.

The separate synthetic ledger reconciles USD 0.654 of total cost across four
cases and shared expenses, or USD 0.327 per accepted task. For a measured
pilot, obtain independent totals from invoices, compute meters and staff time
records over the same period. Preserve terminal outcomes and allocate shared
costs explicitly. Enter the totals under `accountedMicros`. Any category
difference appears in the output and causes a nonzero exit. Keep raw ledgers
under their authorized custody and share an approved aggregate.

## Does extra coordination pay for itself?

Run `node experiments/accepted-task-cost/compare.mjs` for three synthetic
examples. The two routes use the same four cases, with two accepted, one
abandoned and one failed. The candidate adds USD 1.20 of shared expense,
or USD 0.60 per accepted task. At USD 30 per hour the break-even point is
72 seconds of avoided rework per accepted task.

| Scenario | Assumed seconds saved per accepted task | Net benefit per accepted task |
| --- | ---: | ---: |
| Normal | 30 | −USD 0.35 |
| Revision | 72 | USD 0.00 |
| Interrupted | 120 | USD 0.40 |

These are illustrative assumptions. Use the [comparison protocol](../../docs/research/comparative-pilot-protocol.md)
to compare a direct turn, session or Planner under the same task and approval
requirements. Do not use these scenarios as a measured product advantage.

For a private comparison pass a JSON path to the same command. Use
`schemaVersion: 1`, `evidenceClass: "pilot-ledger"`, integer `microsPerHour`,
and two objects named `baseline` and `candidate`. Each needs the following:

- `ledger` in the same format as [the example](synthetic.json), with independently
  accounted totals. Exclude the time valued below from both sets of costs.
- `reworkSeconds` as the integer total over all submitted cases, including
  failed attempts, with the same measurement rule in both arms.
- `gatesPassed` set to true only after verifying all mandatory approval and
  recovery requirements. Missing or failed gates prevent ranking.

The two ledgers must match on case IDs and outcomes. Where acceptance changes,
report the separate outcomes and costs instead of attributing the difference
to saved time. A zero-acceptance cohort is ineligible. Keep private inputs
outside the checkout and review aggregates before sharing.

## Approval recovery comparison

Run `node experiments/accepted-task-cost/recovery.mjs` with Node 24 and a
built workspace. Both arms run the same deterministic purchase workflow,
hold its output in a SQLite file and require an approval for the exact current
draft. The only change is where the review application stores decisions,
either in memory or in its own SQLite file. There is one warmup pair followed
by 20 measured pairs per scenario, alternating the order. Each run gets a
fresh directory. There are no model or external service calls.

A normal case approves the initial cap of 800. A revision reduces the cap to
500 and rejects the old approval ID. The interrupted case also exits the
review process after approval and before the host resumes. If the host
cannot verify a decision, it stays paused until a new synthetic approval.
The driver checks the resulting cap, decision ID and idempotent replay.

Local results from 2026-12-15 on macOS arm64, Node 24.20.0, based on 0e96f153
with the measurement added. Times are medians in milliseconds and include
database setup and close. Interrupted cases include child process startup.
Storage counts both database files after close and excludes volatile memory.

| Case | Memory ms | SQLite ms | Memory bytes | SQLite bytes | Repeat approvals, memory / SQLite |
| --- | ---: | ---: | ---: | ---: | ---: |
| Normal | 4.70 | 5.71 | 12288 | 77824 | 0 / 0 |
| Revision | 9.16 | 10.35 | 12288 | 110592 | 0 / 0 |
| Interrupted | 73.71 | 65.53 | 12288 | 110592 | 20 / 0 |

All 120 measured cases ended with an authorized cap. First resume succeeded
in 20 of 20 interrupted durable cases and zero of 20 volatile ones. The
volatile arm therefore fails a mandatory restart-without-reapproval gate.
Keep that distinction when using the paired ledger calculator.

For a workflow where reapproval is allowed, multiply the measured interruption
frequency by the cost of a repeat review and compare it to the added persistent
storage and operating expense per case. At an illustrative USD 0.60 premium
per case and USD 30/hour, a six-minute repeat review costs USD 3.00 and the
break-even interruption frequency is 20%. This is a sensitivity example.
The artificial mix of cases cannot estimate the frequency of real outages.
A human pilot must measure review time and reconcile the actual expense.
This test compares two storage configurations within AgentPlat. It provides
no ranking against third-party frameworks.
