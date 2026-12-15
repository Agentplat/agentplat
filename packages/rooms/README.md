# @agentplat/rooms

Infrastructure-neutral Agent Room domain contracts and lifecycle services.

Opt-in follow-up source additions provide versioned situations, authorized
multi-Room change feeds and human-reviewed learning proposals around the existing
memory ledger. See [incremental follow-up](../../docs/planner/incremental-followup.md).

Native conversation source additions provide rooted threads, replies, direct
recipients and message pages. Threaded tasks default to selective context;
Planner/workflow calls and notifications preserve their conversation identity.
See [contracts, authorization and adoption](../../docs/planner/conversations.md).

## Installation

```sh
npm install --save-exact @agentplat/rooms@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

`RoomService` coordinates room state, participants, messages, tasks, artifacts,
approvals, policy checks, bounded context and durable domain events. Storage,
agent execution and event delivery are injected through public interfaces.

Approvals may declare `expiresAt`. Human decisions are valid only before that
deadline; an authorized host can apply the separate replay-safe
`requested → expired` transition. Expiry is auditable and can never become an
approval.

```ts
import { InMemoryRoomRepository, RoomService } from "@agentplat/rooms";

const service = new RoomService({
  repository: new InMemoryRoomRepository(),
});

const room = await service.createRoom("tenant-a", {
  title: "Product launch",
  goal: "Prepare a launch brief",
});
```

Use `@agentplat/rooms-postgres` for durable self-hosted deployments. The
in-memory repository is intended for tests and examples.

## Message routing

Agent Rooms can opt into provider-neutral message routing without coupling the
domain to a workflow engine or model provider. Explicit participant references
are resolved deterministically before an injected router is consulted, and a
declared default participant is used only when both earlier stages produce no
assignment.

```ts
import {
  AgentRoomCoordinator,
  PolicyBoundRoomRoutingStrategy,
} from "@agentplat/rooms";

const coordinator = new AgentRoomCoordinator(
  roomService,
  new PolicyBoundRoomRoutingStrategy({
    select: async (request) => chooseEligibleParticipant(request),
  }),
);

const decision = await coordinator.routeMessage({
  tenantId: "tenant-a",
  roomId: room.id,
  messageId: message.id,
  defaultParticipantId: assistant.id,
});
```

Routing returns participant identifiers only. Applications still create and
run ordinary policy-checked Room tasks, so routing cannot grant tool or effect
authority. The router is constrained to the eligible participants supplied by
the Agent Room coordinator.

## Incremental event reads

`RoomService.listEventPage` returns append-only Room events through a
Room-bound cursor with a bounded page size and an explicit `hasMore` flag. The
Rooms API exposes this mode at `GET /rooms/:roomId/events?cursor=...&limit=...`.
Calling the route without either query parameter preserves the original full
event-list response for backward compatibility.

## Execution sessions and human-in-the-loop interventions

`RoomExecutionCoordinator` binds one revisioned execution session to a running
`RoomRun`. Its store uses compare-and-set revisions so concurrent intervention
requests cannot silently overwrite each other. The included in-memory store is
for local development and deterministic tests; durable deployments implement
the same `RoomExecutionSessionStore` port.

```ts
import {
  InMemoryRoomExecutionSessionStore,
  RoomExecutionCoordinator,
} from "@agentplat/rooms";

const execution = new RoomExecutionCoordinator(
  roomService,
  new InMemoryRoomExecutionSessionStore(),
);

const session = await execution.openSession({
  tenantId: "tenant-a",
  roomId: room.id,
  sessionId: "execution-1",
  runId: run.id,
  agentRevisionId: "research-agent@4",
});

await execution.requestIntervention({
  tenantId: "tenant-a",
  roomId: room.id,
  sessionId: session.sessionId,
  expectedRevision: session.revision,
  operationId: "intervention-1",
  requestedByParticipantId: human.id,
  instruction: "Use the approved pricing assumptions.",
});
```

Interventions are accepted only from human participants with the explicit
`run.intervene` permission and only while the bound Room run remains active. Stable operation IDs make exact
replays idempotent and reject conflicting reuse. Resolution records whether an
intervention was applied or rejected; it does not widen participant authority,
tool permissions or Room policy.

A successor execution session may reference a failed predecessor only when it
continues the same Room task. `reconcileSession` projects terminal `RoomRun`
state into the execution session without replaying provider effects.

### Durable intervention dispatch

`RunInterventionDispatcher` claims one pending intervention for a supported
checkpoint under a bounded lease. Concurrent workers use the execution-session
revision as a fencing boundary. If an adapter call fails, the claim remains
leased and another worker can retry it only after expiration; the idempotency
key remains stable across attempts.

`CognitiveRunInterventionAdapter` maps delivery to the Runtime V2 cognitive
`intervention` operation. It binds the request to the cognitive session
revision, tenant, agent, Room run, checkpoint, authority digest and role binding
digest. A completed cognitive operation marks the intervention applied;
refused, abstained or failed outcomes are recorded as rejected.

Execution-session events are stored in revision order and can be read after a
sequence number. The execution session limits interventions to 256, bounding
the associated event history.

## Versioned agent definitions

`AgentDefinitionRegistry` separates a stable agent identity from immutable,
content-addressed definition revisions. A revision binds instructions,
capabilities, tools, knowledge references and a Runtime profile to a SHA-256
digest. Lifecycle state is stored separately and advances by compare-and-set:

```text
draft → published → deprecated
```

Reusing a semantic version with different content is rejected. Exact creation
replays return the existing revision. New execution sessions can be configured
to require a published revision; the registry then verifies the assigned Room
participant, registered agent identity and Runtime platform before storing both
the revision ID and digest in the session.

The in-memory registry store supports local development and tests.
`@agentplat/rooms-postgres` provides the durable multi-process adapter.

## Unified live view

`AgentRoomLiveViewService` combines the Room aggregate, coordination state,
active runs, execution sessions, Handoffs, human contributions, external
deliveries and incremental events. Its composite cursor tracks each append-only
source independently, while the API exposes both bounded polling and a
versioned SSE stream. When stores provide Room-scoped listing, execution
sessions, Handoffs, plans, contributions, memberships and deliveries are
discovered automatically; callers do not need to maintain identifier lists.

PostgreSQL deployments can use the unified operational event reader as the
incremental source. The stream is written transactionally with each source
transition, while a separate durable checkpoint records projector progress.

## Durable coordination failures

Coordination failures are persisted on the claimed item with a stable error
code, category, redacted message, retryability and next-attempt timestamp.
Transient/internal failures use bounded exponential backoff and retain the same
operation ID across attempts. Policy, validation and configuration failures do
not retry automatically.

## Typed planning and participant membership

`AgentRoomPlannerBridge` materializes ordered typed plans into Room tasks,
human contributions, approvals and AgentPlat Handoffs. Deterministic IDs make
restart recovery idempotent, while replans must extend an exact predecessor
version. Steps are materialized progressively only after their dependencies
complete; event-driven reconciliation updates step status, unlocks newly ready
work and records terminal completion or failure.

`RoomParticipantMembershipCoordinator` adds revisioned `invited`, `enabled`,
`suspended` and `left` states, routing eligibility, Handoff eligibility and
allowed agent revisions without changing historical participant records.

## AgentPlat Handoff

`AgentRoomHandoffCoordinator` transfers bounded work context and ownership
between agent participants without relying on free-form delegation text. A
Handoff binds source and target participants, source run/task, published agent
revisions, selected message/artifact references and a non-expanding authority
ceiling.

The target must explicitly accept with `handoff.accept` permission before an
application can bind a running target `RoomRun`. Revision-checked transitions,
maximum depth, self-delegation rejection, participant-path cycle detection and
Room-scoped context validation keep delegation bounded. Terminal target runs
reconcile the Handoff to `completed` or `failed`; recovery may reference only a
failed predecessor.

## Durable coordination loop

`AgentRoomCoordinationRuntime` provides a revisioned inbox for persisted Room
messages and accepted AgentPlat Handoffs. Workers claim one item under a
bounded lease, reuse a stable operation ID across retries, route messages to
eligible participants and dispatch accepted work through an injected
provider-neutral execution port.

Set `automaticCoordination: {}` on `RoomService` to persist a human or agent
message, its Room domain event and its initial coordination item in one
repository transaction. The default coordination identity is `room:<roomId>`;
applications may provide a deterministic `coordinationId` function. If the
repository cannot store the coordination item, the complete message
transaction rolls back.

The runtime fences stale revisions and lost lease ownership. Adapter failure
leaves the claimed item recoverable after lease expiration; successful
dispatch records run IDs and transitions the Room coordination projection to
`executing`, `waiting_for_human` or `completed`. Applications resolve active
items after their bound runs or human contribution complete.

`DefaultAgentRoomCoordinationExecutionPort` is the standard bridge from the
coordination loop to `RoomService`. It creates deterministic tasks from stable
operation IDs, selects a published agent revision, invokes the ordinary
policy-checked `RoomRun`, opens an execution session before provider dispatch,
and reconciles the session after completion. Exact retries reuse completed
tasks and runs. Accepted Handoffs are converted to target tasks, bound while
their run is active and reconciled at terminal state.

`RoomService.runTask` accepts an optional backward-compatible `onStarted` hook
after the run lease is durably renewed and before the provider is invoked. This
is the boundary used to persist execution-session and Handoff bindings before
external computation begins.

`AgentRoomCoordinationWorker` continuously discovers ready coordination state
from stores that implement `listReady`. It supports bounded concurrency,
polling plus explicit wakeup, lease heartbeat renewal, graceful stop and drain,
and aggregate cycle metrics. Its optional `beforePoll` hook can advance the
operational projector before claiming newly accepted Handoffs.

### Checkpoint-aware execution

Room runs invoke `pre_step` before provider execution and `post_output` before
committing a successful result. Providers that execute tools or external
effects must declare and invoke `pre_action`; protected tasks fail before
provider dispatch when that capability is absent and
`requireProtectedActionCheckpoints` is enabled. The enforcement option defaults
to false for backward compatibility in the current release line.

Set `taskOutputAcceptance: "strict"` on `RoomService` to require a final
delivery, or pass a function that selects `"strict"` or `"legacy"` from the
task. Strict acceptance requires non-empty artifact content, a `stop` finish
reason when the provider reports one, and no pending tool calls. A rejected
delivery fails the run before any draft is written. Accepted deliveries enter
the Room as drafts for review. Omitting the option uses legacy completion.

`InterventionAwareRoomRunCheckpointHandler` drains durable interventions for
the current checkpoint through `RunInterventionDispatcher`. Applied
interventions advance the execution-session revision before work continues. A
rejected intervention or checkpoint decision fails closed without widening
authority, tools or policy.

## Human contributions

`HumanContributionCoordinator` models durable human work separately from an
Approval. Requests carry instructions, expected output, dependencies, blocking
behavior, optional assignment and deadline. Revision-checked transitions cover
`requested`, `assigned`, `in_progress`, `completed`, `canceled` and `expired`.

Explicit permissions govern request, assignment, completion and cancellation.
Only the assigned human participant can start or complete work, and referenced
artifacts must belong to the Agent Room. A completed contribution can requeue a
coordination item previously in `waiting_for_human`.

`WorkManagementProvider` and the delivery-store contracts keep external task
systems behind a provider-neutral outbox boundary. External status is a
projection; completion of the AgentPlat human contribution remains the
authoritative coordination signal.

`WorkManagementDeliveryRuntime` operationalizes that boundary with idempotent
enqueue, CAS claims, bounded leases, exponential retry backoff, attempt limits,
provider lookup reconciliation and stable idempotency keys. A provider task is
created once and updated for later contribution revisions. Metrics report queue
counts and the oldest pending delivery. `LocalWorkManagementProvider` is a
deterministic reference adapter for tests and local development.

## Model-specific context budgets

Pass a `BoundedContextBuilder` as `RoomService.contextBuilder` to apply a
host-selected profile to both Room and thread scopes. This example allocates
64,000 UTF-8 bytes and 8,000 input tokens to the serialized Room context for
the selected model.

```ts
const contextBuilder = new BoundedContextBuilder({
  budgetProfile: {
    modelId: selectedModel,
    maximumBytes: 64_000,
    maximumTokens: 8_000,
    countTokens: (serialized, modelId) => tokenizerFor(modelId).count(serialized),
    referenceMessage: "reply-or-thread-root",
    dropOrder: ["transcript", "artifacts", "memory"],
  },
});
```

Supply the selected model's tokenizer. Allocate room for instructions, tool
schemas, provider formatting and output in the surrounding request separately.
The existing `maximumContextBytes` option can tighten the profile's byte cap.
Without a profile, the default byte cap applies to thread scope and Room scope
uses its configured limits.

Count limits and budget trimming report omissions among eligible messages,
artifacts and memory entries in profile mode. Budget trimming removes the
oldest entries within each section in the configured order. Policies and
task reply messages are required. The `reply-or-thread-root` mode also
requires the task's thread root when no reply is set. The builder rejects
requests when required context is unavailable or exceeds either limit.

## Knowledge and Room tool bridges

`KnowledgeBundleRegistry` stores immutable, content-addressed knowledge bundle
revisions. Each semantic version is bound to one SHA-256 digest, documents are
size/count bounded and exact retries return the existing revision. Published
agent definitions reference bundles through `knowledgeRefs`.

`KnowledgeBundleRegistry.readFragment` returns a retrieval result with a
citation to an exact UTF-16 span in the selected revision. Pass both `start`
and `end` to the standard knowledge read tool for the same result under the
agent's bundle grants. Persist the citation with the decision and use
`resolveFragment` to verify and recover the original text after a correction
is published. The caller supplies verified tenant authority to registry
methods.

`registerAgentRoomToolBridges` installs provider-neutral tools for listing and
reading authorized knowledge, saving/searching scoped memory and emitting
versioned artifacts. Memory and artifacts pass through `RoomService`, retaining
tenant isolation, policy boundaries and provenance. The standard knowledge
resolver reads references from the published agent revision rather than model
input.

## Memory revision pages

The in-memory and PostgreSQL revision stores implement
`PagedMemoryRevisionStoreV1`. `listRevisions` orders a memory's records by
revision number, including records written at the same time. Continue with
`nextCursor` for the same tenant and memory ID to stay within the original
revision range while new revisions are appended. These are storage methods
for trusted hosts. Historical reads for an application principal go through
`MemoryRevisionServiceV1.read` and its authorization and retention checks.

## Promote a Session

`promoteSessionToRoom` atomically turns a completed ephemeral simulation into a
governed Room through `RoomService`. Session speakers become Room participants
and the bounded Session transcript becomes ordinary Room messages; no second
durable simulation model is introduced.

```ts
import { promoteSessionToRoom } from "@agentplat/rooms";

const promotion = await promoteSessionToRoom(service, {
  tenantId: "tenant-a",
  session: sessionResult,
  speakers,
  room: {
    title: "Approved negotiation",
    goal: "Review and operationalize the simulated agreement",
  },
});
```

Incomplete sessions require `allowIncomplete: true`. Promotion records source
session, turn and timestamp metadata so consumers do not mistake the imported
transcript for messages originally authored inside the Room lifecycle.

## Agent interaction configuration (opt-in)

Agent Definition revisions accept an optional `interaction` binding:

```ts
const instruction = { schemaVersion: 1, interactionMode: "instruction" } as const;
const purpose = {
  schemaVersion: 1,
  interactionMode: "purpose",
  governanceId: "retention-governance-v1",
} as const;
// Pass either as `interaction` to AgentDefinitionRegistry.createRevision(...).
```

Omitting the field preserves legacy instruction behavior and canonical digests.
Explicit bindings are included in the immutable definition digest. Use
`resolveAgentInteractionBindingV1(definition)` to inspect the configured mode;
metadata and runtime profiles cannot override it. Invalid bindings are rejected.

Purpose revisions are **candidates only**: storage and publication do not verify
the governance reference or activate execution. `resolvePublishedRevision` and
the default coordination execution port reject purpose candidates before work is
created. A mixed recipient batch is preflighted before dispatch. Instruction
agents can continue in a Room containing purpose candidates.

This is not a system-wide governance enforcement claim: direct `RoomService`
tasks and custom execution integrations remain legacy APIs without a governance
head. Do not copy a purpose candidate into an unbound participant runtime and
interpret that as supported purpose execution. Inception recording and owner-authorized configuration are implemented in source.
The opt-in instruction execution profile is described below; purpose activation
now requires the qualified mission composition described below.
See [the implementation plan](../../docs/agent-governance/implementation-plan.md).

## Persisted owner governance (opt-in)

`AgentGovernanceServiceV1` and `InMemoryAgentGovernanceStoreV1` provide owner-only
purpose/mode configuration, scoped expiring delegates, revision CAS, immutable
history and two-party ownership transfer. Inject a host-verified authentication
and authorization port; caller-supplied actor IDs cannot establish ownership.
New configurations start suspended; admitted instruction agents can now use the
opt-in governed execution profile described below.
See [configuration and API usage](../../docs/agent-governance/configuration.md).

## Inceptions and assessments (opt-in)

`AgentInceptionServiceV1` stores contributions from persisted Room messages and
five assessment outcomes, bound to governance and scoped evidence. It provides
append-only reassessment with CAS/idempotency and inert work proposals only.
Use `InMemoryAgentInceptionStoreV1` with the same in-memory governance store.
See [inception usage](../../docs/agent-governance/inceptions.md).

## Attention signals (opt-in)

`AttentionSignalServiceV1` and `InMemoryAttentionSignalStoreV1` provide immutable
signal/reference catalogs, authenticated observations, freshness coverage and
bounded durable evaluation wakeups. Owner/delegate configuration uses existing
governance; collector and worker permissions are separate. Hosts schedule ticks
and supply an idempotent evaluation sink. See [signals](../../docs/agent-governance/signals.md).

## Governed instruction execution (opt-in)

`AgentExecutionControllerV1`, `AgentExecutionLimitServiceV1` and
`InMemoryAgentExecutionStoreV1` add adapter admission, immutable pending-task bindings,
current-epoch checks, mandatory limits and cumulative reservations. Opt in through
RoomService's `executionGovernance` and `requireGovernedExecution` options. Activation
is owner-controlled; purpose mode requires the qualified mission composition.
See [execution and reconciliation](../../docs/agent-governance/execution.md).

## Qualified purpose mission cycle (opt-in)

`PurposeMissionServiceV1` wraps existing Room plans with scoped mission issuance,
current-evidence deliberation, governed work and outcome review. Pass its `control()`
to the execution controller and use a paired mission/execution backend. The optional
`createPurposeRoomInputPortV1` routes ordinary messages to inceptions, never tasks.
Purpose execution is available only through this composition; standalone publication
still creates no authority. See [missions](../../docs/agent-governance/missions.md).

See [governed continuity](../../docs/agent-governance/continuity.md) for objective 8: ancestry budgets, mixed-mode Handoffs, model replacement and qualified evolution receipts.

Run the [persistent support demonstration](../../examples/agent-purpose-support/README.md) to compare instruction and purpose modes, owner correction and process restart against PostgreSQL.

## Versioned memory and controlled definition changes (source profile)

`MemoryRevisionServiceV1` adds opt-in personal/shared revisioned memory with
verified access ports, validity, retirement and immutable history.
`resolveMemoryRevisionSnapshotV1` and `registerMemoryRevisionReadToolV1` share its
authorized view. `AgentDefinitionChangeServiceV1` composes existing Room approval,
evaluation evidence and governance for reviewed definition selection/reversal.
See [integration and limits](../../docs/architecture/persistent-agent-learning-implementation.md).
### Shared periodic budgets and scheduled follow-up

Opt-in APIs add a shared account across Planner/reason/task/review/direct
calls and other model jobs, plus timestamp intents and prepared notice delivery.
They reuse existing workflow result ownership and preserve unknown cost/delivery
outcomes for reconciliation. Hosts supply verified identity, calendar/urgency
policy, prices and transport adapters. See the [guide](../../docs/planner/shared-budgets-and-notices.md)
and [two-consumer example](../../examples/planner-operations.mjs). The
[1.5.0 release record](../../docs/releases/1.5.0-distribution.md) covers
distribution and consumer checks for shared budgets and prepared notices.

### Actor-private conversations (opt-in)

Use `ActorRoomConversations` with a `RoomConversationStore` and live host
`RoomAccessPolicy` for multi-human Rooms. Legacy Room APIs are trusted internal
surfaces and do not enforce human conversation isolation. See the
[integration contract](../../docs/rooms/actor-private-conversations.md) before enabling sharing.

### Host-authorized Planner initiatives (opt-in)

`AgentRoomPlanner.observeInitiative(scope, id)` records an immutable
`PlannerInitiativeObservationV1` in the existing Planner CAS state. The host's
`initiatives.resolve` supplies deterministic eligibility, a reason, evidence
references and an owner-authorized `PlannerInitiativeAdmissionV1`. Observation
calls no reasoner, connector or delivery adapter. Its resolver must also remain
local and deterministic. ID-only replay returns the original snapshot, including
its original source/grant generation; it never reconstructs authority from a
reconnected source. Observations are historical eligibility assessments, not a
promise that permission is still current.

`selectInitiative(scope, id)` explicitly chooses an eligible observation for
execution. Mode changes do not select old observations. The host revalidates the
saved admission, and the engine resolves the persisted external/timer trigger,
pins it to `initiative:${id}`, and uses the existing event inbox, operation
journal, Room budget and optional shared budget. External event payloads cannot
supply initiative authority. Expired or denied selections retain a suppressed
record and reason. Unselected obsolete subject revisions coalesce; selected
history and newer evidence remain distinct.

The opt-in `RoomPlannerPorts.initiatives` port requires separate `propose`,
`execute` and `verify` adapters. These must expose only their declared read
sandbox, with no generic tool discovery or external writes. Generic Room
execution/materialization adapters are not used. Every provider dispatch must
first call `call.assertModelCall()`, and every additional source read must first
call `call.assertRead(tool, roomId)` at the actual sink. Call `assertCurrent()`
immediately before protected effects. `assertModelCall` permits one provider
dispatch per journaled operation; all reason, repair, task and review admissions
consume the same run ceiling. Failed/uncertain operations and read attempts keep
their claims. Admission snapshots on calls are data; native fences recheck the
persisted grant and host `assertCurrent` before dispatch and publication.

`maximumCalls`, `maximumReadCalls` and `maximumCostMicros` apply across the whole
logical investigation. The execution window starts after successful local/shared
budget admission; budget waiting does not consume it. Trigger freshness remains
separate. A stopped/expired run is not automatically renewed or replayed. This
initial capability offers no allowance-renewal API: the host must not mint a new
ID to bypass consumed or uncertain allowance. Caps and permission stops remain
inspectable in `state.initiatives[].stopReason`; active objectives become
`waiting`. One active initiative investigation per Room proceeds until terminal
or stopped; uncertain operations retain their reservations and block conflicting
initiative work. Known late costs are always retained, while stale actionable
notifications are durably suppressed.

For durable workflow calls, use
`RoomPlannerWorkflowCalls({ ..., bindCall: (scope, id) => planner.operationCall(scope, id) })`.
The workflow persists the admission snapshot and rebinds model/read claims from
the native operation rather than deserializing functions or trusting payload
permissions. Initiative workflows without matching rebound authority fail
closed. Existing owner-message and unadmitted external-event behavior is
unchanged. Local tests establish bounded behavior only; release publication,
policy activation, source permissions and live provider qualification remain
separate host actions.

## Agent mail channel

`@agentplat/rooms/mail-channel` provides a provider-neutral mailbox for an agent with
an authenticated owner and host-authorized private Room topics. Configure an
address pool, verified account directory, topic authorization and send policy.
Provisioning serializes address reservations across tenants in one store.
`appendChat` and `privateThread` expose a topic transcript that combines private
chat with mail to and from the owner. `correspondence` scopes the external view
to one recipient, and `reviewInbox` and `fileInbound` expose clean unsolicited
messages for manual filing. Address ownership and topic access are checked at
each authorized operation.

Only a trusted receiving adapter may construct the inbound envelope, including
the actual recipient, independently validated sender and content verdict.
Message-ID, In-Reply-To and References are correlation data. A domain, displayed
From header or embedded instruction conveys no permissions. Even verified-owner
mail is classified as data that requires authenticated confirmation before it
can authorize an action. Correlation is scoped to the mailbox and participant,
deduplicates wire and provider IDs, and can resolve replies after their parent
arrives. Third-party messages have their own projection and never enter the
owner's private transcript.

`MailTransport.send` must be idempotent across a lost acknowledgment. The
channel first persists the exact envelope with a stable key. A transport that
cannot reconcile an uncertain provider submission must surface it for review
before resending. Return the provider's final wire Message-ID if it differs
from the application Message-ID. `SqliteMailChannelStore` implements the local
transaction port for a dedicated SQLite connection. `LocalMailTransport` accepts
an optional durable store to emulate idempotent delivery and capture messages
without network use. Its synthetic reply helper is intended for local tests.

For application delivery, `pendingInbound(access, limit?)` returns unacknowledged
verified owner mail that starts a conversation, and owner or third-party mail
resolved to an existing topic. Out-of-order replies become eligible as their
correlation data arrives. The host calls `completeInbound(access, message.id)`
only after its side effects succeed. Both methods are scoped to the authorized
owner's mailbox. This is an at-least-once contract. Keep application effects
idempotent by the stable entry ID, since concurrent readers or a crash before
acknowledgement can present the same entry again. Acknowledging an entry keeps
its message available in its conversation and suppresses subsequent delivery.
