# Work-management connector evaluation

**Draft for owner review.** Destination selection depends on demand and
maintenance coverage. The existing
[Asana adapter](../../packages/work-management-asana/README.md) projects
contributions from AgentPlat Agent Rooms through
[`WorkManagementProvider`](../../packages/rooms/src/work-management.ts).
Use that boundary for a delivery feasibility check before proposing an
external package.

## Gather demand

Interview five teams with a usable Room workflow or a concrete plan to build
one. Record anonymized team ID, required workflow, current destination and
frequency, authority and tenant boundaries, permitted data, usable APIs,
recovery expectations, and whether the team can help maintain the integration.
Keep source records private. Check that consent covers any summary shared.

| Profile | Candidates | Evidence needed |
| --- | --- | --- |
| Notification projection | Teams or Slack | Repeated handoff need, stable update or lookup identity, approved data scope and a maintenance owner. |
| Review-task projection | Jira or ServiceNow | Repeated task or review need, stable update or lookup identity, an approved way back to a Room and a maintenance owner. |

Rank demand by requesting teams and frequency. Screen each destination for
API fit, recovery, scoped access and maintenance cost. Record the decision date,
reviewer and evidence links. Choose two only when
the evidence supports both. Record alternatives and why they were deferred.
No teams have been interviewed as part of this draft.

## Simulator acceptance

Simulate both profiles using the same work-management contract and different
provider IDs. Run the
[projection profiles test](../../tests/work-management-projection-profiles.test.mjs)
alongside the
[existing retry and reconciliation tests](../../tests/rooms-work-management.test.mjs).

```sh
corepack pnpm --filter @agentplat/rooms... build
node --test tests/work-management-projection-profiles.test.mjs tests/rooms-work-management.test.mjs
```

Use synthetic IDs, no credentials and no network calls. Confirm the profiles
can project the same request independently, reconcile by stable identity after
a lost acknowledgement, and update the existing projection when the Room
revision changes. A notification provider requires retrievable identity and
an update strategy before it is eligible for this contract.

Route decisions to Agent Rooms. External receipts and external status are
delivery evidence. Rooms owns approval, identity, version and decision
history. A simulator establishes behavior at this contract only. Validate
vendor identity, rate limits, scopes and recovery separately after selection.
