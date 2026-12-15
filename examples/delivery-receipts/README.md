# Planner notice delivery receipts

An AgentPlat Planner prepares a notice for a pending human review. The native
`createRoomPlannerNoticeDeliveryV1` bridge enqueues it through
`ScheduledFollowupServiceV1`. The worker passes the outbox delivery ID to the
synthetic destination as its idempotency key. Retries preserve the Planner notice
ID, subject revision, milestone key and outbox ID.

| Display state        | Evidence                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `prepared`           | The Planner communication exists and has yet to appear in the delivery outbox.                                                          |
| `queued` / `sending` | The native outbox holds a pending record or a delivery claim. For this bridge, the Planner's `delivered` flag acknowledges the enqueue. |
| `accepted`           | The outbox recorded a technical acceptance reference from the destination.                                                              |
| `uncertain`          | The attempt lacks a confirmed outcome. Retain the identity and look up destination evidence before deciding whether to retry.           |
| `read`               | The recipient's independently authenticated inbox recorded an explicit open for the accepted notice.                                    |
| `canceled`           | The outbox discarded stale pending work before a send.                                                                                  |

Run from the repository root after installing workspace dependencies.

```sh
corepack pnpm --filter '@agentplat/rooms...' build
node --test examples/delivery-receipts/receipts.test.mjs
```

The scenarios interrupt enqueue, send, reconciliation and read confirmation.
They replay acknowledgements, expire a claim, cancel a queued notice and expire
recipient access before claim and again at the adapter fence. Reconciliation
uses a separately authorized operator and either a destination acceptance or an
explicit refusal bound to the attempt. An empty destination lookup leaves the
notice uncertain. An explicit refusal allows a delayed retry with the same
delivery ID. After a lost reconciliation response, replay the original request
with its operation ID and expected revision. The Room's approval remains
requested through the authenticated open and changes only through a separate
human decision in `RoomService`.

The example reconstructs workers over shared in-memory stores. It exercises
transition and replay behavior with a synthetic destination and reader. A host
can use the [PostgreSQL outbox adapter](../../docs/planner/shared-budgets-and-notices.md#persistence-and-verification)
for process-restart persistence and provide its own verified destination receipts,
recipient evidence and authorization. An authorized send can complete before a
later cancellation takes effect.
