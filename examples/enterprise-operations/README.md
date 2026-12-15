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

## Backup expiry and transfer

Run the restore command above and `node --test examples/enterprise-operations/owner-transfer.test.mjs`.
The restore exercise uses one synthetic custodian and a logical clock in
milliseconds. The previous logical dump reaches normal expiry at 100 and a
hold keeps it until 200. A reader cannot remove it. After the hold ends, the
custodian verifies both file hashes, records the removal intent and removes
the old file. The exercise interrupts before recording completion. A retry
reconciles the missing file with the prior intent and preserves the replacement
and the ledger prefix. The final withdrawal check still denies queued work.
These times are fixture values. Actual retention schedules, multiple holds
and independent storage protection belong to the operator.

The owner transfer test composes session stop handles, revisioned memory,
action approvals and scheduled follow-up with in-memory stores. It removes
the departing owner's membership before clearing the session. The new owner
must accept the handoff and approve the new target. Private memory remains
private, the old approval loses authority while retaining attribution, and
an outdated pending request cannot be approved. The old queued notice is
suppressed and a fresh one reaches the successor once. A real handoff also
needs durable membership, audit storage and a multi-worker revocation fence.

## Recover pending work across a Rooms upgrade

Prepare trusted, isolated npm installations of `@agentplat/rooms` and
`@agentplat/rooms-postgres` at 1.11.0 and 1.12.0 respectively for each
installation. Keep each installation's transitive AgentPlat dependencies on
its selected version using npm overrides and retain the lockfiles. Pass
absolute paths to their two `node_modules` directories, old first.

```sh
node examples/enterprise-operations/rooms-restore.mjs "$OLD_MODULES" "$NEW_MODULES"
```

The optional exercise runs code from both specified installations. The
database is created in the same temporary cluster as the other exercises.
In three local trials, the 1.11.0 worker exited after persisting its claim
and before dispatch. A second task required approval. The test stopped old
writers, dumped the schema at 020, verified a rollback copy with the old
reader and ran 021 on the primary copy. The original claim blocked dispatch
until its lease expired on a controlled clock. Two independent pools raced
to recover it. One call succeeded and the other received a conflict. The
second task ran only after approval. Each trial produced two completed tasks
and two artifacts. The exercise covers synthetic drafts with known outcomes.
Do not retry an uncertain external effect without a destination receipt.

| Change | Before migration | Rollback boundary |
| --- | --- | --- |
| Rooms 021 | Pause admissions, drain outbox writers and record pending leases and decisions. | Restore a verified 020 backup before resuming old workers. Account for post-backup writes first. |
| Workflows 002 | Pause dispatch and record operation receipts. Schedule index creation outside peak load. | Check receipt continuity and scan cost before removing the index. |
| Mesh 005 | Stop dispatch and inventory rejected dependencies. | The down migration retains terminal rejection decisions. Reconcile before reactivation. |
| Collective Sync 003 | Pause reduction and capture cursors, prefixes and byte accounting. | Verify replay and byte limits against an isolated restore before switching readers. |

Only the Rooms row was exercised across the two releases. The other rows are
planning guidance. No mixed-version writer compatibility is assumed.

## Isolated local deployment

Prepare the dependencies with network access from the repository root. Use
a local Docker Engine with Compose v2, Bash, Node 24 and a verified local
[Qwen2.5-0.5B-Instruct Q4_K_M file](../../docs/portable-execution.md#local-chat-completions-measurement)
outside the repository. The script checks the model SHA-256 before launch.

```sh
export ROOMS_TEST_IMAGE=agentplat-rooms:local-check
docker build -f examples/rooms-api/Dockerfile -t "$ROOMS_TEST_IMAGE" .
docker pull postgres:16-alpine@sha256:38fc304aa5b136f221507ef048367b45c83eb46f171b72bb944de128966a79d6
docker pull ghcr.io/ggml-org/llama.cpp@sha256:d7bc6cb6d0c55b20fa7e61fc2dc1398190b89e8911b9cac146fe2aee7a9efcbe
export MODEL_FILE=/absolute/path/to/qwen2.5-0.5b-instruct-q4_k_m.gguf
bash examples/enterprise-operations/isolated.sh
```

The rehearsal uses a new Compose project, preloaded images with pull disabled,
a read-only model mount, CPU and memory limits and an internal network with
no published ports. It runs the migration separately against a PostgreSQL
service, checks readiness and submits a synthetic task from inside the API
container. It checks network membership and the absence of an IPv4 default
route in the API container. Stop the model and the next task must fail without
creating a second artifact. Rotation recreates the model with a new ephemeral
key, confirms HTTP 401 for the old key and restarts the API with the new one.
The retry produces the second artifact. The script verifies a clean API exit
and removes the project and volumes.

The keys are disposable test values visible to the local Docker administrator.
This example uses a development tenant header. Keep it isolated. Connected
preparation includes image builds, model acquisition and updates. A deployment
must separately verify its egress policy, DNS, credential distribution and
storage lifecycle. The check does not measure model accuracy or production load.
