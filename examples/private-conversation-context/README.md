# Bounded context for actor-private conversations

This example uses `ActorRoomConversations.execute` with an in-memory AgentPlat
Agent Room conversation. The trusted host selects task dependencies and applies a
UTF-8 byte limit to the exact JSON passed to each local test double. The example
uses synthetic identities, model responses and delegation.

## Run from the repository root

Use Node.js 22.13+ and the workspace dependencies from the lockfile. If the
checkout needs setup and the dependencies are cached, use
`corepack pnpm install --frozen-lockfile --offline`.

```sh
corepack pnpm --filter @agentplat/rooms... --workspace-concurrency=1 run build
node examples/private-conversation-context/demo.mjs
node --test --test-concurrency=1 examples/private-conversation-context/private-task.test.mjs
```

The demo prints one omission record immediately before each simulated send to
the primary provider, the substitute provider and the delegate. It prints only
the destination label, message counts and byte counts for each attempt. The
tests capture the outbound JSON in memory to verify its exact contents.

## Integration boundary

1. The application supplies actor, tenant and Room from verified identity and a
   server-authorized route. `execute` checks Room permissions, the conversation
   audience and required message references. Its trusted callback receives the
   authorized conversation snapshot.
2. The application assigns an opaque task ID and chooses the current request,
   required references, optional references in priority order and a byte budget. At each
   dispatch it checks current read, write and execute permissions and the
   destination's grant for this actor, conversation, task and message IDs.
   Membership and recipient permission are independent checks.
3. The host sends the request and authorized task references only. Every message
   is projected to its ID, role and content. The selection leaves reply links,
   nested references, author IDs and unrelated history in the host. If required
   material is withheld or exceeds the serialized byte limit, the attempt stops.
   Optional references that exceed the remaining budget are skipped so later,
   smaller references can still fit.
4. An explicit provider-unavailable result triggers a fresh authorization and
   selection for the substitute. Delegation passes through the same boundary
   with its own grant. Only a completed result reaches `execute` for persistence,
   where AgentPlat rechecks execute and write permissions and applies its existing
   revision check.

The fixture models policy with in-memory grants and sends with local callbacks.
The demonstrated cap covers the exact JSON delivered to those callbacks. For a
real provider or delegate, apply the cap at the last serialization boundary so
adapter-added message content and request framing are accounted for. Bind the
final check to the actual destination, including any retry. Use fresh recipient
state and keep Room readers and the full transcript on the trusted host side.
Revocation takes effect at subsequent checks. Content accepted by a recipient
before revocation can remain with that recipient.

The tests cover actor and tenant isolation at dispatch, destination grants,
omission counts, current references and mid-task revocation. The AgentPlat
Evidence Boundary here is this local execution path and its in-memory policy.
