# `@agentplat/rooms-api`

Hono transport adapter for the public AgentPlat Agent Room framework. The
package contains no database, runtime, or web-server choice: applications
inject a `RoomService` and mount the returned Hono app in their preferred
server.

## Installation

```sh
npm install --save-exact @agentplat/rooms-api@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

```ts
import { createRoomsApp } from "@agentplat/rooms-api";

const app = createRoomsApp({ service });
export default app;
```

By default every route except `GET /health` requires an
`X-Agentplat-Tenant-Id` header. This is a trusted local-development boundary,
not an authentication protocol. A production application should inject an
authenticator that resolves its verified identity to an AgentPlat
`TenantContext`:

```ts
const app = createRoomsApp({
  profile: "enterprise",
  service,
  auth: async (request) => {
    const identity = await authenticateWithYourIdentityProvider(request);
    return identity ? { tenantId: identity.tenantId, actor: identity.actor } : null;
  },
});
```

The enterprise profile requires an explicit host authenticator at startup and
requires a human, machine or system actor ID on authenticated routes. It binds
approval request and decision actors to that identity. Supply the Room
participant ID through the host's verified membership mapping. Injected route
groups with their own authentication, such as runner routes, retain that
boundary. Apply host authorization to the routes and resources you expose.
See the [enterprise integration recipe](../../docs/getting-started/integration-controls.md).

Successful API responses use `{ "data": ... }`; errors use
`{ "error": { "code", "message", "details"? } }`. Tenant IDs supplied in
request bodies or query parameters are ignored—the authenticated tenant is
always authoritative.

Adapter error details are hidden by default. `exposeErrorDetails: true` is
available for local debugging and should not be enabled on an internet-facing
deployment.

## Routes

- `GET /health`
- `POST /rooms`, `GET /rooms`
- `GET /rooms/:roomId`, `PATCH /rooms/:roomId`
- `POST /rooms/:roomId/pause|resume|complete|archive`
- `POST /rooms/:roomId/participants`
- `POST /rooms/:roomId/messages`
- `POST /rooms/:roomId/tasks`
- `POST /rooms/:roomId/tasks/:taskId/run`
- `POST /rooms/:roomId/artifacts`
- `POST /rooms/:roomId/artifacts/:artifactId/versions`
- `POST /rooms/:roomId/approvals`
- `POST /approvals/:approvalId/approve|reject|request-revision`
- `POST /approvals/:approvalId/expire` (authorized machine/system actor only)
- `GET /rooms/:roomId/events` (optional `cursor` and `limit` for bounded pages)

When native conversation reads are enabled through `conversations`:

- `GET /rooms/:roomId/messages` accepts `threadId` or `rootsOnly=true`, with an
  optional `limit` (1–200, default 50) and opaque `cursor`.
- `GET /rooms/:roomId/messages/:messageId` looks up a message in that Room.

Reuse the query filters when passing `nextCursor` as a query value.

When an optional `RoomExecutionCoordinator` is injected:

- `GET /rooms/:roomId/execution-sessions/:sessionId`
- `POST /rooms/:roomId/execution-sessions/:sessionId/interventions`
- `GET /rooms/:roomId/execution-sessions/:sessionId/events?after=...`

Applications may additionally inject an execution event stream to expose
`GET /rooms/:roomId/execution-sessions/:sessionId/events/stream` using the
versioned AgentPlat SSE envelope. Authenticated actor identity overrides any
request-body participant identifier.

### OpenAPI for message reads and execution

Export a document matching the enabled routes. Local describes the default
tenant header. Enterprise describes the reference bearer integration.

```sh
node --input-type=module -e '
import { createRoomsOpenApi } from "@agentplat/rooms-api";
console.log(JSON.stringify(createRoomsOpenApi({
  profile: "enterprise",
  conversations: true,
  execution: true,
}), null, 2));
' > rooms.openapi.json
python3 packages/rooms-api/examples/generate-python-client.py rooms.openapi.json rooms_client.py
```

The OpenAPI 3.1 document covers message lookup and paging, execution session
lookup, intervention submission, and resume-by-sequence event reads.
`executionEventStream: true` adds the optional SSE route when execution is
enabled. The JSON routes and the SSE handshake document the same error envelope,
including HTTP 502 for an upstream adapter error. After the stream starts, a
transport failure cannot change the HTTP status. The generator supports the JSON routes. The loopback transport test
exercises message paging, authenticated intervention and event replay.
Room lifecycle, writes outside the intervention route, approvals, Room event
pages and other optional route groups still need machine-readable contracts.

When an optional `AgentDefinitionRegistry` is injected:

- `POST /agents`
- `POST /agents/:agentId/revisions`
- `GET /agents/:agentId/revisions`
- `GET /agents/:agentId/revisions/:revisionId`
- `POST /agents/:agentId/revisions/:revisionId/publish`
- `POST /agents/:agentId/revisions/:revisionId/deprecate`

Tenant scope always comes from the configured authenticator. Lifecycle writes
require the expected lifecycle revision.

When an optional `AgentRoomHandoffCoordinator` is injected:

- `POST /rooms/:roomId/handoffs`
- `GET /rooms/:roomId/handoffs/:handoffId`
- `POST /rooms/:roomId/handoffs/:handoffId/accept|reject`
- `POST /rooms/:roomId/handoffs/:handoffId/bind-run|reconcile`

Authenticated actor identity overrides source, acceptance and rejection
participant identifiers supplied in request bodies.

When an optional `HumanContributionCoordinator` is injected:

- `POST /rooms/:roomId/human-contributions`
- `GET /rooms/:roomId/human-contributions/:contributionId`
- `POST /rooms/:roomId/human-contributions/:contributionId/assign`
- `POST /rooms/:roomId/human-contributions/:contributionId/start|complete|cancel`

Authenticated actor identity overrides requester and lifecycle actor IDs.

With both human contributions and work management configured:

- `POST /rooms/:roomId/human-contributions/:id/deliveries/:providerId`
- `POST /rooms/:roomId/human-contributions/:id/deliveries/:providerId/retry`
- `GET /rooms/:roomId/work-management/metrics`

When a `KnowledgeBundleRegistry` is injected:

- `POST /knowledge-bundles/:bundleId/revisions`
- `GET /knowledge-bundles/resolve?reference=...`
- `GET /knowledge-bundles/documents/:documentId?reference=...`

When `AgentRoomLiveViewService` is injected:

- `GET /rooms/:roomId/live`
- `GET /rooms/:roomId/live/stream`

Optional query parameters filter coordination, execution-session, Handoff and
human-contribution projections. When they are omitted, configured stores are
queried by Room and all known projections are discovered automatically. The
returned composite cursor resumes every event source independently.

With planning and participant membership configured:

- `POST /rooms/:roomId/plans`
- `GET /rooms/:roomId/plans/:planId`
- `POST /rooms/:roomId/plans/:planId/materialize`
- `POST /rooms/:roomId/plans/:planId/replan`
- `POST /rooms/:roomId/plans/reconcile`
- `PUT|PATCH /rooms/:roomId/participants/:participantId/membership`
- `GET /rooms/:roomId/participant-memberships`

`GET /rooms/:roomId` returns the complete aggregate projection produced by
the domain service, including participants, transcript, tasks, artifacts and
versions, approvals, policy and memory context, runs, tool calls, child rooms,
and ordered audit events.

## Agent governance endpoints (opt-in)

The optional `agentGovernance` service exposes configuration reads, paged history
and controlled operations under `/agents/:agentId/governance`. It authenticates
raw requests independently; the development tenant header is not owner identity.
See [governance configuration](../../docs/agent-governance/configuration.md).

## Inception endpoints (opt-in)

The optional `agentInceptions` service adds intake and assessment history beneath
`/rooms/:roomId/agents/:agentId/inceptions`. It independently authenticates raw
requests and distinguishes submit, assess and read permissions. These endpoints
never dispatch tasks. See [inception usage](../../docs/agent-governance/inceptions.md).

## Attention signal endpoints (opt-in)

The optional `attentionSignals` service exposes candidate definitions/references,
source observations, current coverage and worker operations under
`/agents/:agentId/attention`. Raw-request authentication distinguishes owner,
collector and worker permissions. See [signals](../../docs/agent-governance/signals.md).

## Execution limit endpoints (opt-in)

The optional `executionLimits` service publishes/reads immutable limit candidates
under `/agents/:agentId/execution-limits`. Owner-only staged activation uses the
existing authenticated governance operations endpoint. No refund or effect-settlement
endpoint accepts unverified claims. See [execution](../../docs/agent-governance/execution.md).

## Qualified purpose mission endpoints (opt-in)

The optional `purposeMissions` service exposes authenticated issue, revise, cancel,
evaluate, outcome review and history under `/agents/:agentId/purpose-missions/:missionId`.
Clients cannot supply an assessor verdict or bypass the existing effect path.
See [missions](../../docs/agent-governance/missions.md).
