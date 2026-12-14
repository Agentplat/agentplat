# Connect controls to the execution path

## Drafts, approvals and effects are distinct

The proposal API demo generates drafts and approves artifacts. It does not
execute protected external effects. The separate `demo:controls` host uses:

```js
const service = new RoomService({
  repository,
  runtime,
  requireProtectedActionCheckpoints: true,
});
```

The library default remains false for compatibility. With this option enabled,
protected tasks require a runtime that declares `pre_action` support. The
provider must also **await the checkpoint before each protected effect**.
Declaring support alone does not intercept arbitrary provider code.

The controls demo requests and grants task approval through RoomService, then
uses the existing `onCheckpoint` hook to demonstrate an independent denial.
The HTTP run endpoint does not accept executable hooks from request bodies.
Hosts integrate checkpoint policy on the server, never as client-supplied code.

Run from the repository root with a development PostgreSQL environment:

```sh
corepack pnpm --dir examples/rooms-api demo:controls
```

The script asserts approval is required before provider execution, rejection
before an incompatible provider runs, and checkpoint denial before a local
effect. It simulates response loss after the effect commits and retries with
the same task identity. A PostgreSQL unique key admits one fixed-payload local
receipt. The example-owned effect schema is removed afterward; Room history
remains. No domain migration is introduced.

This sink proves idempotency for one fixed local payload. Real sinks must bind
identity to payload and scope, reconcile ambiguous outcomes and atomically
apply their own idempotency/fencing rules. A checkpoint, Room approval or
PostgreSQL adapter cannot make an arbitrary external API exactly-once.

## Integrate verified identity


Use `createRoomsApp({ profile: "enterprise", service, auth })` to require
an explicit authenticator at startup and a verified actor on each authenticated
request. The local profile retains its development tenant header.

The [reference AuthProvider](../../packages/auth/examples/oidc-auth.mjs) uses
JWT access tokens for API requests. Configure the trusted issuer and API
audience server-side. For an OIDC issuer, discovery can provide the trusted
JWKS URI for a JOSE `createRemoteJWKSet` resolver. Bind discovery to the
configured issuer and trusted HTTPS endpoints. The API validates the signature,
issuer, audience, token type and lifetime using JOSE. The membership directory
maps the verified issuer, subject and client to an active human or service
identity and supplies the tenant and permissions. It is consulted on each
authentication so membership removal takes effect even for an unexpired token.
The synthetic issuer rotates its local JWKS with an overlap window and then
removes the old key. For the identity and token roles, see
[OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html) and
[the JWT access token profile](https://www.rfc-editor.org/rfc/rfc9068).

## Bind approval operations to Room permissions

The [synthetic policy](../../packages/rooms-api/examples/enterprise-policy.mjs)
allowlists the routes for a single Room and maps each authenticated subject to
its Room participant. Tenant membership and participant bindings come from
the host. The policy checks each operation before forwarding it. RoomService
also checks that the decider is a human Room participant with the relevant
approval permission.

| Operation | Assigned role and permission | Delegation and resource scope |
| --- | --- | --- |
| Request approval | Submitter with `approval.request` | A human or service submits for its own mapped participant in the Room. |
| Approve, reject or request revision | Human reviewer with `approval.resolve` | The requester cannot decide its own request. RoomService records the mapped reviewer and checks the approval target. |
| Consult approvals | Room reader with `room.read` | The Room aggregate contains approvals for the assigned Room. |
| Expire a pending approval | Service worker with `approval.expire` | RoomService enforces the expiration deadline. The HTTP adapter uses the authenticated service actor. |
| Revoke authority for future effects | Human administrator with `approval.revoke` | A host operation records which approved grant was revoked and who revoked it. The historical approval remains available. |
| Request a run intervention | Human operator with `run.intervene` | The execution coordinator checks Room participation and binds the request to the execution revision. |

Role assignment, participant mapping and revocation are host responsibilities.
The sample grants permissions directly and delegates no authority transitively.
In this API line, RoomService supports decisions and expiry for pending
approvals. The sample implements revocation of a previously approved grant
in host policy. All policy instances share a host decision journal. In one
transaction per tenant, Room and approval, `commitDecision` records revocation
or checks for prior revocation and records the checkpoint decision. Return
`{ recorded: true }` only after commit, with `allowed: true` only for a
currently eligible, unrevoked checkpoint. Missing or failed acknowledgements
stop the effect. A later revocation cannot retract a prior admission.
The test rebuilds the policy while retaining the in-memory journal. Process
restart requires a durable host journal and a durable Room repository.

## Qualify each effect provider

Construct RoomService with `requireProtectedActionCheckpoints: true`.
Register the provider with `supportedCheckpoints: ["pre_action"]`. At every
external write or protected tool call, await the provider context checkpoint
with the operation payload. The host's server-side `onCheckpoint` checks
the approval binding, expiry, revocation and intended operation. Record the
decision before returning from the hook and propagate failure to the caller.

```js
await context.checkpoint({
  checkpoint: "pre_action",
  payload: { operation: "write" },
});
await effectSink.write();
```

Use the [enterprise regression test](../../packages/rooms-api/test/enterprise.test.mjs)
as a provider conformance scenario. Run the protected task with a denied or
revoked grant and assert one recorded denial and zero sink calls. Then allow
a multi-effect task and assert an authorization decision before each sink
call. Repeat with each provider and effect path you enable. The sample uses an
in-memory journal and sink. A host that needs durable audit or cross-process
revocation must connect its policy journal and effect sink to durable storage.
Authorization at the checkpoint and effect-sink idempotency address separate
failure modes.

The [Rooms HTTP contract](../../packages/rooms-api/README.md#openapi-for-message-reads-and-execution)
documents the covered JSON transport and the local Python consumer check.
