# Enterprise operations rehearsals

The [enterprise operations dossier](../../docs/security/enterprise-operations.md)
describes application ownership and acceptance criteria. These examples are
local and synthetic. They use no real model, connector, customer data or
application database.

Build the required packages from the repository root, following the workspace
installation instructions, then run the examples.

```sh
pnpm --filter @agentplat/rooms-postgres... --filter @agentplat/inference-control... --workspace-concurrency=1 build
node --test examples/enterprise-operations/controls.test.mjs
node examples/enterprise-operations/rooms-restore.mjs
```

The restore rehearsal requires PostgreSQL server and client binaries on PATH.
It starts a fresh instance with TCP disabled and a private Unix socket, seeds a
Room, takes a logical backup and restores it to a second database in that
instance. It compares the Room aggregate and both event views, checks one
deliberately missing post-backup approval, rejects duplicate or unauthorized
decisions, and runs the recovered draft task once after authorized approval.
It prints measured recovery time and data loss. The time objectives apply
only to this fixture. The rehearsal removes its temporary cluster and archive
on exit.

The controls exercise checks admission, suspension, an ambiguous outcome,
receipt-based reconciliation and reopening with a new epoch. The host audit
and egress tests use in-process test doubles. They check the shape of a minimal
authorization record, refusal before a confirmed audit receipt, duplicate
collection and review of every proposed destination. A deployment must exercise
its own audit durability, network enforcement and connector receipts.

The sharing rehearsal uses actor-scoped conversations and Action Approval to
bind a preview to the content, revision and audience. It blocks self-approval
and invalidates the decision when the content or audience changes. Publication
is an in-process result. The cost rehearsal uses Shared Budget to reconcile an
overrun and late charge against a synthetic two-period statement.
