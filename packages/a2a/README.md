# `@agentplat/a2a`

Opt-in A2A 1.0 JSON-RPC interoperability using official JavaScript SDK 1.1.0.
Public AgentPlat contracts hide SDK wire types. Supports agents and Room team
services, messages, tasks, streaming, continuation, cancellation and reconciliation.

- Root: `A2AClient`, `A2AServer`, `discoverA2AAgent`, controlled network retrieval,
  typed execution ports and `InMemoryA2AStateStore`.
- `/rooms`: published definition projection, Room-backed services and result drafts.
- `/mesh`: existing admission/assignment/lease/fence authorization bridge.
- `/morphogenesis`: Capability State Fusion, canonical recruitment proposals and
  the existing Candidate Discovery port.
- `/postgres`: durable task/correlation/reservation CAS and migration ledger.

Authentication, domain authorization, idempotent local execution bindings and
network egress controls are required host dependencies. Discovery never grants
authority. Unknown remote outcomes are not automatically resent. A2A does not
supply AgentPlat checkpoint, restore or inference intervention.

See `docs/interop/a2a-agent-registry.md`, ADR 0053 and
`examples/a2a-registry/demo.mjs`. Run repository commands `pnpm test:a2a`,
`pnpm example:a2a` and `pnpm verify:a2a-consumer`.

## Request and subscription timeouts

Unary operations use a 30-second total timeout by default. Set
`connectionTimeoutMs` to bound the time to response headers separately.
`streamTimeouts` controls streaming sends and `subscriptionTimeouts` controls
`watch()`. Both profiles support `connectionMs`, `idleMs`, and `totalMs`.
Streams default to 30 seconds to headers and 30 seconds waiting for body bytes.
Set a total duration when needed. An explicit legacy `timeoutMs` remains the
fallback total duration for streams. The response byte limit applies to all
requests, including streams.

After an interrupted subscription, call `watch(entryId, operationId)` again
to reconcile the known task before resubscribing. The operation ID correlates
the existing delegation and the task ID identifies the remote execution.

## Installation

```sh
npm install --save-exact @agentplat/a2a@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.
