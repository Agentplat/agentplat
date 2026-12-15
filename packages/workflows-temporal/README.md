# `@agentplat/workflows-temporal`

Optional Temporal transport for Governed Durable Workflows V1. AgentPlat stores
remain authoritative for definitions, process/task state, signals, outcomes,
idempotency and execution authority. Temporal supplies wakeups, activity retry,
durable timers and history rollover.

## Installation

```sh
npm install --save-exact @agentplat/workflows-temporal@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

In a process that sends wakeups, declare `@temporalio/client` if the process
creates the Temporal client. In a process that builds workflow bundles or
runs a worker, declare `@temporalio/worker` directly:

```sh
npm install @temporalio/worker@^1.24.0
```

Use the same Temporal SDK version for the client, worker and workflow
packages. The worker SDK supplies its own source-map dependencies.

`TemporalProcessRunnerV1` commits `start`, `signal` and `cancel` through an
injected authoritative runner before calling Temporal `signalWithStart`.
`TemporalWorkflowReconcilerV1` discovers committed runnable state and recovers a
lost client notification.

The Temporal workflow calls one bounded `advanceProcess` activity, sleeps
without consuming a worker and uses `continueAsNew`. Reconstructing a
`ProcessRunV1`, approval, outcome or authority decision from Temporal history is
unsupported.

Notification failure is visible to the caller after the AgentPlat mutation has
committed. Retrying the same mutation is safe and the reconciler remains the
background recovery path.

Activity operations are scoped to the Temporal execution chain, so processes
in the same tenant can advance at the same cycle and revision. Activity
retries reuse the recorded operation ID. Activities scheduled before the
identity change retain their recorded IDs across replay and retry.

## Reconciliation pages

With a PostgreSQL workflow store, each call to `reconcile({ tenantId, limit,
cursor })` visits a bounded page. Persist the returned `nextCursor` with the
same tenant scope and pass it back on the next call, even if notifications
failed. A null cursor ends the sweep. Start a new sweep without a cursor to
retry failures and pick up work that became eligible during the previous one.
Replaying a page after a caller restart can resend its notifications.

The sweep fixes its deadline cutoff on the first page, visits timers due by
that cutoff first, and advances by tenant and run identity within each
priority. The store reads current state on each page, so work inserted or
reprioritized behind the cursor is picked up on a later sweep. Stores that
only implement `listRunnableProcessRuns` retain single-page reconciliation.

## Activity retry profiles

Set `activityRetryProfile` on `TemporalWorkflowNotifierV1` or in the workflow
start input to pin a versioned activity policy for the execution chain.
`schemaVersion: 1` requires `startToCloseTimeoutMs` and `maximumAttempts`.
Optional fields set the schedule-to-close timeout, retry intervals, backoff
coefficient and exact Temporal `ApplicationFailure` types to exempt from retry.
Omitting the profile retains the ten-minute start-to-close timeout and five
attempts. Changes to notifier settings apply when starting a new workflow
chain. Continuations use the profile recorded in the original input.
