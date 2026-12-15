# AgentPlat Architecture

**Defines:** the repository-level architecture and package boundaries. **Status:** implemented documentation.

AgentPlat is layered from core IDs/contracts and events through runtime, sessions, rooms, tools, memory, planning, collective control, trust, inference control and mesh adapters. PostgreSQL, Redis and HTTP packages are adapters; domain contracts remain portable.

Start points: `packages/core`, `packages/runtime`, `packages/rooms`, `packages/collective-runtime`, `packages/mesh`, `packages/mcp` and `examples/`. Use package READMEs for API details and ADRs for architectural decisions.

## Execution

```mermaid
flowchart LR
  App[Application or Rooms API] --> Room[AgentPlat Agent Room]
  Room --> Runtime[Agent runtime]
  Runtime --> Provider[Registered provider]
  Room --> Coordination[Optional Collective Runtime]
  Coordination --> Mesh[Optional Agent Mesh peers]
```

Rooms own tasks, runs, artifacts and approvals. Runtime executes through a
registered provider. Collective Runtime coordinates work across agents, and
Agent Mesh extends coordination across peers.

## Persistence

```mermaid
flowchart LR
  Room[Room service] --> Port[RoomRepository]
  Port --> Memory[In-memory adapter]
  Port --> Postgres[PostgreSQL adapter]
  Postgres --> DB[(Room state and events)]
  DB --> Delivery[Event delivery and projections]
```

The selected repository determines where Room state and artifact revisions
survive. Persistent event delivery and projections consume committed records.
An external effect uses its own persistence and recovery boundary.

## Authority

```mermaid
flowchart LR
  Identity[Application verifies identity] --> Policy[Room policy and human approval]
  Policy --> Gate[Connected action checkpoint]
  Gate --> Effect[Application effect adapter]
  Effect --> Journal[(Effect sink and receipt)]
  Policy --> History[(Room approval history)]
```

A human reviewer resolves the Room approval for its declared target. An
explicitly connected action checkpoint checks permission to proceed. The
application's effect adapter and sink confirm whether an external write
committed and retain the operation receipt for retries. In the protected
action example, the example-owned PostgreSQL effect table records the stable
operation ID, and the Room retains approval and execution history. See the
[integration controls](getting-started/integration-controls.md).

## Optional compositions

Specified future evolution is kept separate from implemented package behavior.
The [agent purpose governance design](./agent-governance/README.md) specifies
additive instruction/purpose interaction modes, owner-governed configuration,
signals and inceptions. Interaction configuration, persisted owner governance, inert inception assessments, bounded signal wakeups
and execution controls are implemented in source. The qualified purpose mission
profile composes existing Room plans, governed tasks and outcome review. Bounded
delegation and evolution continuity retain existing authority owners; see the
adoption guide for supported limits and source qualification evidence.
The [Governed Durable Workflows V1 design](./workflows/README.md) defines the
implemented core process runner, task/outcome integrity, PostgreSQL and Temporal
adapters, the Agent Room gate bridge and progressive autonomy. Unchecked
acceptance items remain explicit non-claims.

The [Agent Morphogenesis profile history](architecture/morphogenesis-evolution.md)
describes the opt-in organizational capabilities and their authority owners.

A2A interoperability is opt-in through `@agentplat/a2a`. The shared
`@agentplat/agent-registry` indexes published local references, external Agent
Cards and explicit Room services without owning their definitions or execution.
Its PostgreSQL adapter and A2A task/correlation store use the existing migration
ledger. Room results remain drafts; Mesh keeps admission/assignment/lease
ownership; Morphogenesis uses Capability State Fusion and its existing Candidate
Discovery port to produce advisory recruitment proposals. See
[ADR 0053](adr/0053-a2a-agent-registry.md) and the
[integration guide](interop/a2a-agent-registry.md).

The opt-in Edge Runner Hub (`packages/runner-hub`) dispatches tenant-scoped tasks
to external WebSocket workers, using PostgreSQL leases and session fencing.
`packages/runner` provides the portable client. The Hub attaches to an existing
Node HTTP server, and its authenticated routes can be mounted through
`createRoomsApp({ runnerRoutes })`. Execution policy and external-effect
idempotency remain application responsibilities; see the
[Hub integration guide](../packages/runner-hub/README.md).

The opt-in [persistent agent composition](architecture/persistent-agent-learning-implementation.md)
adds revisioned personal/shared memory under Rooms, a PostgreSQL adapter with an
independent migration ledger, exact memory snapshots and reviewed definition
selection through existing governance. Workflows, outcomes and external
notification ownership retain their existing boundaries.

The opt-in `@agentplat/artifacts` package provides tenant-scoped durable work
products, immutable content revisions, compare-and-set updates and reference
events. Applications register its create/read/update tools explicitly through
the existing runtime `ToolRegistry`. The PostgreSQL adapter persists artifact
heads and revisions; event delivery uses a transactional outbox. HTML remains
inert and consumers isolate previews. See the
[package guide](../packages/artifacts/README.md) and
[PostgreSQL adapter](../packages/artifacts-postgres/README.md).
