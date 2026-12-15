# @agentplat/memory

Memory and retrieval contracts for scoped agent context.

## Installation

```sh
npm install --save-exact @agentplat/memory@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

This package defines sessions, messages, knowledge sources, vector-store references, retrieval results and retriever interfaces. It is designed for tenant-aware memory systems where context boundaries are explicit.

`InMemoryMemoryStore` provides an isolated local adapter and rejects cross-tenant session access.

The adapter copies sessions and messages on write and on read. Use
`new InMemoryMemoryStore({ idempotentMessages: true })` for session-scoped
message IDs. An exact retry returns the stored message. Reusing an ID with
different message data raises `CONFLICT`. The default accepts repeated IDs for
legacy callers.

`PagedMemoryStore.listMessagePage` orders messages by their stored timestamps
and uses append order for equal timestamps. Start a traversal without a cursor
then pass each `nextCursor` as `after` for the same tenant and session. The
traversal sees the messages present when its first page was read, including
when later appends have earlier timestamps. A fresh first page sees new
appends.

`RetrievalResult.citation` can preserve a knowledge bundle revision reference,
document ID, UTF-16 span, and fragment digest alongside the retrieved text.
Resolve citations against the tenant's revision registry and compare the
resolved text with the quote used in the decision.
