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
