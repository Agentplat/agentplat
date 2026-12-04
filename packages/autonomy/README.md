# `@agentplat/autonomy`

Evidence-gated progressive supervision for governed AgentPlat actions.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/autonomy@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

Levels are `blocked`, `propose_only`, `approve_all`, `approve_sample` and
`autonomous`. Promotion is one level at a time and requires current coverage,
minimum evidence, consecutive healthy windows and cooldown. Degradation is
immediate; exact caller-configured critical reason codes can drop directly to a
configured floor.

The controller decides supervision only. It never creates a Room approval,
Action Grant, authority, budget or external effect. `./actions` composes a
decision as a narrowing guard around the existing governed Action Gateway.
`./workflows` derives bounded evidence windows from exact delayed workflow
outcomes.

An unavailable store denies. Missing or stale outcomes cannot promote a
segment. Segment keys, action types, reasons and outcome types are opaque caller
vocabulary.

## Standing permissions

`StandingPermissionServiceV1` stores an exact operation, situation and
recipient with allowed labels, exceptions, expiry, and total and per-case caps.
A pending rule binds the source digest, scope and reviewed rule to its review
digest. Confirm and revoke through a principal resolved by the authenticated
owner session. Treat email headers and retrieved text as evidence.

Use `inspect` for a preview. At the effect sink, call `claim` with the exact
payload digest and facts resolved by the host. A claim and its usage record
commit in one scope transaction. Multiple matching rules, exceptions and limits
require individual approval. External and unknown origins are denied. Revocation
blocks new claims. Reconcile effects already admitted through the effect
transport and its idempotency key.

Each claim audit contains the decision, request/case digests and the rule ID
and review digest when a rule applied. Host stores must serialize transitions,
claims and audit append. Use the in-memory implementation for tests, or the
standing permission adapter from `@agentplat/autonomy-postgres`.
`repeatedStandingPermissionObservationsV1` detects exact matches across
distinct cases and approval IDs for the host to propose a separate rule for
review. Individual actions can use AgentPlat Action Approval and Action
Admission for approval, dispatch accounting and effect reconciliation.
