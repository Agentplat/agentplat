# @agentplat/mcp-runtime

Self-hosted MCP adapter for an AgentPlat deployment. This package does not connect clients to a shared AgentPlat service: the host application creates the server with its own `RoomService`, identity resolution, authorization policy, durable idempotency store and audit sink.

## Installation

```sh
npm install --save-exact @agentplat/mcp-runtime@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

All mutations require an idempotency key and explicit `confirm: true`. Deploy it beside the runtime it operates; never expose it with the development identity provider in production.

## Mutation recovery

A key identifies one mutation per tenant, actor and tool action. The server
authorizes every attempt and binds the key to the Room and normalized tool
arguments. Retries with changed arguments or a different Room return an error.

The existing `IdempotencyStore` supports serialized use by MCP servers sharing
the same store object in one process. A saved result can be returned after its
audit write succeeds. If execution stopped before a result was saved, the
server reports an uncertain mutation and requires host reconciliation. An
unbound receipt written by an earlier release also requires reconciliation.
Never discard an uncertain reservation or submit a fresh key until the host
has verified the outcome.

Configure `recovery` with these three integrations for recovery across processes.

- A durable `AtomicIdempotencyStore` with atomic insert-if-absent and consistent
  reads of acknowledged writes. Keep its reservations and receipts for the
  full retry period.
- A `McpMutationRecovery` adapter that uses the stable operation and resource
  IDs to return the original Room result on replay. It must commit the effect
  and its result together, or recover the original result from authoritative
  data and only run the callback if it can safely do so. A lookup followed by
  an unfenced write leaves a race between callers.
- A durable audit sink that accepts identical retries of the same record ID.
  The runtime retries audit delivery until it can return a completed receipt.
  Configure a globally unique ID generator if you provide one.

`InMemoryIdempotencyStore` is suitable for local use. Restart recovery depends
on the persistence of the store, Room mutation and audit sink supplied by the
host.
