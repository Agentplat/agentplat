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

## Private conversation recovery

The same command runs a separate synthetic exercise with the optional
actor conversation store. It creates two tenants, each with an author,
reviewer and Room owner. The two tenants reuse the same Room, conversation
and message identifiers. Each store uses one pooled connection. A trusted
host sets the tenant role within each transaction. The application checks
the actor on every operation. Ownership does not grant access to another
person's conversation.

| Layout | Database control | Maintenance to account for |
| --- | --- | --- |
| One shared schema | PostgreSQL row policies constrain reads and writes to the tenant role. | One migration ledger. Review coverage on each table and after every schema change. |
| One schema per tenant | Each role receives privileges on its own schema only. | Two ledgers for this example. Run migrations and check restore status for each schema. |

The dedicated cluster creates non-login roles for the two test tenants.
Administrative connections create the fixtures and perform recovery. The
test exercises lower privileges through transaction-local role changes and
checks that the previous role is restored after successful and failed work.
Do not give a client the administrative connection or allow it to select a
role. Test production privilege boundaries with the actual login identities.

1. Back up the conversation database. Record a withdrawal in a separate
   database after the backup. Close the writer connection.
2. Restore the stale backup into quarantine. Confirm that the marker is
   present in storage and that search and queued delegation remain denied.
3. Refuse a missing receipt. Interrupt a deletion before commit and check
   that the old row still exists while the queue remains blocked. Reopen the
   gate only after replay commits, a second replay changes zero rows, and
   tenant checks pass.
4. Confirm the old task cannot dispatch and the private export is empty.
   Revoke access during execution for a different actor. Confirm that a late
   answer cannot change the conversation.
5. Take another logical backup and restore it into a fresh database.
   Verify the five retained conversations and the absence of the withdrawn
   conversation, including the other tenant's copy with identical IDs.

The report separates private migration and restore timings from the shared
Room recovery objectives. Migration timing includes schema and grant setup.
Restore timing includes database creation and the logical restore, excluding
replay and reopening. The fixtures use one quiescent cluster, one mutable
document per actor and one independent withdrawal record. An actual recovery
needs independently protected ledger storage, a completeness check for every
withdrawal since the backup, a writer fence and retention handling for old
copies. This exercise does not implement those deployment controls.

As a positive control the second tenant can run an authorized synthetic job
with the same identifiers after recovery. Three local runs on Node 24.20.0
and PostgreSQL 16.11 (2026-12-15, based on 51477ac4) produced the following
results for this small fixture. Ranges cover three observations per layout.
They are not service objectives or estimates of production performance.

| Layout | Schema and grant setup | Restore before replay | Withdrawn / retained | Stale / authorized dispatches |
| --- | ---: | ---: | ---: | ---: |
| Row policies | 7–8 ms | 47–57 ms | 1 / 5 | 0 / 1 |
| Separate schemas | 9 ms | 50–66 ms | 1 / 5 | 0 / 1 |
