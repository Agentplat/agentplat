# @agentplat/rooms-temporal

Optional Temporal transport for durable Agent Room coordination. Agent Room
state, leases, operation IDs and recovery remain owned by `@agentplat/rooms`
and its stores; Temporal supplies wakeups, activity retry and history rollover.

## Installation

```sh
npm install --save-exact @agentplat/rooms-temporal@latest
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

Applications bind `runCoordinationCycle` to their
`AgentRoomCoordinationRuntime`, bundle `agentRoomCoordinationWorkflow` in a
Temporal worker and call `TemporalAgentRoomCoordinationAdapter.notify` after a
durable inbox mutation.

```ts
import {
  createTemporalAgentRoomActivities,
  TemporalAgentRoomCoordinationAdapter,
} from "@agentplat/rooms-temporal";

const activities = createTemporalAgentRoomActivities({
  runtime: coordinationRuntime,
  store: coordinationStore,
});

const adapter = new TemporalAgentRoomCoordinationAdapter({
  client: temporalClient,
  taskQueue: "agentplat-agent-rooms",
});

await adapter.notify({
  tenantId,
  roomId,
  coordinationId: `room:${roomId}`,
  expectedRevision,
});
```

Register `activities` on a Temporal worker whose workflow bundle exports
`agentRoomCoordinationWorkflow` from `@agentplat/rooms-temporal/workflow`.
Workflow history contains wakeup and retry coordination only; reconstructing a
Room or deciding authority from Temporal history is unsupported.

Run package contracts with `pnpm test`. With a disposable Temporal Server at
`TEMPORAL_ADDRESS`, `pnpm test:real` exercises signals, activity binding,
worker restart and `continueAsNew`.
