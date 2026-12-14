# @agentplat/workflows

Workflow contracts and a deterministic V1 runner for long-running agentic
processes.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/workflows@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

This package defines tasks, task runs, process definitions, stages, artifacts and workflow stores. It gives agentic products a durable vocabulary for orchestration, retries, handoffs, status tracking and output capture.

The existing contracts and `InMemoryWorkflowStore` remain available. The
additive V1 surface provides validated task, wait, signal and generic gate DAGs,
canonical definition/state digests, idempotent process operations and an
`InMemoryProcessRunnerV1` for local composition and conformance-oriented tests.
Every task attempt is retained as a revisioned `TaskRunV1` with its exact
handler/prompt/model/policy/tool binding, input digest, stable idempotency key,
usage and result references. Bounded leases support heartbeat renewal and
generation-fenced takeover. An old owner receives cooperative abort and cannot
settle after replacement. Ambiguous protected effects become `indeterminate`
until explicit reconciliation; they are not silently retried.

The in-memory and PostgreSQL stores bind the exact start request to creation
of revision zero. Retrying that request resumes the initial advance while the
run is at revision zero. Subsequent retries return the current run. Retrying
with changed request bytes fails. A legacy run with a missing start receipt
still needs explicit reconciliation.

By default, `advance` retains its request identity even when the run stays
at the same revision. Pass `retainNoProgress: false` for polling, as
`InMemoryProcessWorkerV1` does. An idle poll does not bind its identity.
An advance that changes the run retains the request and rejects changed bytes
on replay. The built-in stores enforce the retained operation limit at
admission and allow one extra cancellation receipt if the ordinary limit is
full and the run has no retained cancellation. Signal admission also enforces
the retained signal limit and verifies duplicate signal bytes.

```ts
import {
  createProcessDefinitionV1,
  InMemoryProcessRunnerV1,
} from "@agentplat/workflows";

const definition = createProcessDefinitionV1({
  processId: "process:review",
  version: "1",
  name: "Review process",
  stages: [
    {
      schemaVersion: 1,
      stageId: "prepare",
      name: "Prepare",
      kind: "task",
      taskDefinitionId: "task:prepare",
      taskDefinitionVersion: "1",
      dependsOn: [],
    },
    {
      schemaVersion: 1,
      stageId: "decision",
      name: "Decision",
      kind: "await_signal",
      signalType: "decision.recorded",
      dependsOn: [{ stageId: "prepare", outcomes: ["succeeded"] }],
    },
  ],
});
```

`InMemoryProcessRunnerV1` is browser-safe and intentionally makes no restart,
multi-process, durable timer or exactly-once external-effect claim. Effectful
executors must honor the stable task idempotency identity and protected effects
still require the existing AgentPlat action boundary. Durable integrations are available in `@agentplat/workflows-postgres`,
`@agentplat/workflows-rooms` and `@agentplat/workflows-temporal`. See the
[component maturity matrix](../../docs/component-maturity.md) for evidence and
integration obligations; the in-memory runner itself remains non-durable.

`@agentplat/workflows/outcomes` adds delayed outcome attribution, version-bound
distribution summaries and a coverage monitor that distinguishes healthy,
insufficient, stale and unavailable evidence. Outcome types, reasons, subjects
and sources are opaque caller vocabulary; the package does not define a generic
accuracy metric or treat missing outcomes as success.

## Recoverable execution and settlement

`runRecoverableExecution(identity, ports, prepare)` composes a single
invocation with reservation, durable result storage and settlement. A caller
can use it for a measured model call and deliver the resulting value after
settlement. The caller supplies the operation identity, immutable input
fingerprint, authority, result type and settlement policy.

- The reservation port grants exclusive invocation authority for an operation.
  Keep this decision durable for the retry horizon across workers and restarts.
- The result port durably creates a record scoped to the operation before
  settlement begins. A saved result survives settlement interruptions and
  delivery retries. Reusing an operation key with different recorded input
  returns `conflict`.
- The settlement port uses the stored value and must make repeated calls for
  that operation idempotent, including concurrent calls and lost receipts.
- A reserved operation without a result returns `pending`. An invocation
  whose outcome cannot be confirmed records `unconfirmed`. Both states
  preserve the reservation for reconciliation. Resolve ambiguous attempts
  using the caller's execution records and settlement policy.

`prepare` validates inputs before reservation and returns the invocation
function. Preparation must be free of external effects. Durability and
isolation depend on the supplied ports. External delivery keeps its own
idempotency key.
