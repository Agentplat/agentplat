# @agentplat/sessions

Typed, ephemeral multi-agent turn orchestration over an `AgentRuntime`. Sessions
coordinate speakers, bounded history, stopping rules, usage and one unified
event stream. They do not persist Rooms or grant tool permissions.

## Installation

```sh
npm install --save-exact @agentplat/sessions@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

```ts
import { createMultiAgentSession } from "@agentplat/sessions";

const session = createMultiAgentSession({
  runtime,
  tenant: { tenantId: "local" },
  speakers: [buyer, seller],
  maxRounds: 4,
  stopMarkers: ["DEAL AGREED"],
});

for await (const event of session.stream({ input: scenario, signal })) {
  // session_started, turn_started, token, turn_completed, stop_reason...
}
```

Use Agent Rooms when work must be durable, approval-gated or governed. An
optional session sink can record an event trail without changing the scheduler
contract.

For product-ready interactive sessions, the package also provides explicit
live-to-fallback provider switching (`fallbackPlatform`), token and
application-estimated cost guardrails, typed UI capability flags, and the
`buildScenarioInput` helper for simple form-driven scenarios. Fallbacks emit
`turn_failed` and `provider_fallback`. Turn events keep the same `turnId`
throughout a fallback and carry the provider run identity in `attemptId`.
The reducer clears the live turn text on `provider_fallback`, including when
replaying older records without an attempt identity.

Pass `attemptBudget` to reserve funds before each provider attempt. To use an
existing shared budget account, pass the result of `createSessionSharedBudgetV1`
from `@agentplat/rooms`. Configure the host's authenticated context, account,
category, maximum cost per attempt and effective USD token prices. A denied
reservation stops the session with `cost_budget`. An attempt with missing or
unpriceable usage keeps its hold for reconciliation through the shared budget
service. The reservation operation ID is `session:` followed by the
`eventRecordDigestV1` of `{ sessionId, attemptId }` from the turn event.
The existing `maxCostUsd` option remains a soft cap applied after completed turns.

Use `@agentplat/sessions/http` for a Fetch-compatible stop registry. Its local
`createMemorySessionRegistry({ ttlMs })` implementation cleans up idle handles,
and `handleSessionStop` accepts an authorization hook. Use
`@agentplat/sessions-redis` for a multi-instance pub/sub control path. The Redis
adapter stores only owner leases; AbortController remains local to the process
running the stream.

For browser clients, use `createSessionEventReducer` with
`subscribeAgentSse` from `@agentplat/streaming`. Sessions can also emit
append-only `SessionEventRecord` values through `eventSink`; choose
`sinkFailureMode: 'required'` to fail closed when the sink is unavailable.
