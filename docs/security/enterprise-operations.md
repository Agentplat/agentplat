# AgentPlat enterprise operations dossier v1

This evaluation profile covers a self-hosted application with Agent Rooms,
PostgreSQL and an optional governed effect boundary. The reference data and
rehearsals are synthetic. Record the application's exact package and adapter
versions, lockfile digest, schema heads, active integrations and report date
with every completed review.

- **Licensing and dependencies.** Review the repository [license](../../LICENSE)
  and [notices](../../NOTICE), then derive a dependency and license inventory
  from the consumer lockfile and the shipped images or packages. Include
  PostgreSQL, model weights or hosted terms, browser and interpreter services,
  tools and any external collector in the reviewed profile.
- **Maintenance.** Apply the [current release policy](../stability.md), keep a
  qualified upgrade owner, and budget for rollback and older deployment
  continuity. Track private vulnerability readiness through the
  [security policy](../../SECURITY.md).
- **Cost.** Obtain actual host, database, backup, audit and provider estimates
  for the selected workload. Separate fees, variable usage, reserved usage,
  late adjustments and staffing. Record currency, billing unit, time zone
  and price revision per operation.
- **Continuity and data handling.** Use the inventory and recovery gates below.
  Keep an access-controlled copy of the versioned inventory and release
  decisions with the application owner. Procurement receives the approved
  summary rather than raw Room contents, credentials or incident reports.

## Roles and review decisions

These are application roles to assign during onboarding. Record a named
primary and backup in the deployment's private ownership register. The matrix
uses the voluntary NIST AI RMF functions Govern, Map, Measure and Manage as
evaluation guidance. Results are internal acceptance evidence. See the
[NIST AI RMF Core](https://airc.nist.gov/airmf-resources/airmf/5-sec-core/).

| Risk                                                  | Decision and enforcing control                                                            | Accountable role | Evidence and review trigger                                                             |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------- |
| Unclear ownership or continued access after departure | Revoke ingress and effect authority, then authorize specific shared work for transfer     | Identity owner   | Revocation and offboarding drill at onboarding, on role change and quarterly            |
| Private content becomes shared                        | Require exact content, revision and audience review at the publication boundary           | Data owner       | Two-user walkthrough and out-of-scope probe after each authorization or indexing change |
| Wrong or unknown external recipient                   | Allow only reviewed routes for the current tenant, class and purpose at each transmission | Data owner       | Synthetic route trace on each provider, region, retention or fallback change            |
| Uncertain effect or exceeded authority                | Suspend affected admissions, fence original workers and reconcile authoritative evidence  | Incident lead    | Pause and reconciliation drill on connector changes and quarterly                       |
| Missing or overbroad evidence                         | Require confirmed records for protected operations and minimize data at emission          | Audit owner      | Collector outage and privacy replay at policy or schema change                          |
| Restored data or authority is stale                   | Compare backup position, decisions, receipts and deletions before enabling workers        | Database owner   | Timestamped restore drill after schema changes and quarterly                            |
| Unplanned model or connector cost                     | Bind price version and reconcile against a separate statement                             | Billing owner    | Monthly close plus each rate change                                                     |

## Data flows and inventory

Use the following as a starting register for one organization. Assign a retention
period and legal-hold handling for every enabled copy before accepting real
data. Export an inventory scoped using the caller's verified tenant, with the
fields below and the deletion/recovery status. Keep physical addresses and
credential references in the private register.

| Data class                        | Subject or owner             | Typical location                                                                 | Correlation key                            | Retention decision                                     |
| --------------------------------- | ---------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------ |
| Private conversation and session  | Current actor                | Actor conversation store, execution session, cached prompt or index if installed | Tenant + actor + conversation and revision | Conversation and derived-copy expiry                   |
| Shared artifacts and decisions    | Room owner and reviewers     | Room store, artifact versions, indexes or delivery queue                         | Tenant + Room + object/revision            | Active lifecycle, historical access and hold           |
| Views, memory and background work | Data owner                   | Projection/checkpoint stores, memory indexes, work and timer queues              | Tenant + originating revision + derived ID | Invalidation and backlog expiry                        |
| Effect and spend records          | Connector and billing owners | Admission and grant stores, workflow checkpoints, destination receipts           | Tenant + effect + attempt + billing period | Reconciliation window and finance policy               |
| Audit and backups                 | Audit and database owners    | Domain and operational streams, audit collector, encrypted backups               | Tenant + event/sequence or backup position | Evidence retention, archive expiry and deletion ledger |
| Inference and tooling data        | Data owner                   | Provider or local receiver, connector records and provider-side retention        | Approved route revision + operation        | Contracted deletion and approved retention             |

For each active route record sender, exact destination and identity, content
fields, purpose, region, retention configuration and where it is enforced.
Treat conditions that cannot be verified as unknown and block the route
before sending. Apply the same rule to subsequent turns, retries, redirects
and substitutes. Enforce the decision at the transport boundary, including
DNS, redirects and any SDK path that can bypass it.

| Route             | Data crossing the boundary                                                   | What to verify in the selected deployment                                    |
| ----------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Model or assessor | Selected prompts, context, outputs and usage                                 | Model identity, endpoint, region, logging and retention                      |
| Browser           | Granted URL to the host fetcher, then HTML to Browser if rendering is remote | Both recipients, redirect controls, headers, snapshot retention and region   |
| Interpreter       | Approved script and explicitly mounted files                                 | Runner location, output retention, filesystem and network limits             |
| Tool or connector | Allowed request fields and result or receipt                                 | Endpoint identity, grant binding, resource version and downstream forwarding |

See the [personal agent guide](../getting-started/personal-agent.md) for its
concrete Browser and Interpreter paths. Trace a synthetic marker from
ingress through all enabled sinks, including debug logging, retries, provider
interfaces, backup and exports. Reconcile missing or unexpected copies before
sign-off. The in-process route test covers policy evaluation for a model
attempt. The inventory export and active transport capture belong to the
application.

### Removal and restore

Register a withdrawal with a restricted, independently retained deletion
ledger. Stop new use, invalidate search and memory revisions, revoke cached
access, and remove or anonymize mutable copies. Record unresolved provider
copies and any approved hold with owner, scope, expiry and release procedure.
Use opaque audit references at emission and retain linkage separately. If
existing immutable records contain content, restrict access and handle expiry
under the applicable policy for the entire retention unit.

Restore into quarantine with producers, workers, indexes and external
delivery disabled. Apply withdrawals recorded after the backup, rebuild
affected projections, and confirm the marker is absent from reads, search,
background work and export. Document backup expiry and test the first backup
taken after the withdrawal. Sign off on data loss and retention exceptions
before restoring traffic. A deletion exercise for actual stores and providers
is required before using this procedure as deployment evidence.

### Bounded withdrawal rehearsal

The [local restore example](../../examples/enterprise-operations/README.md#private-conversation-recovery)
checks the optional actor conversation ledger after restoring a snapshot
that predates a withdrawal. It uses a separate receipt database and compares
two tenant layouts. A failed replay leaves application traffic disabled.
The second restore verifies absence from the next logical backup. The
[expiry exercise](../../examples/enterprise-operations/README.md#backup-expiry-and-transfer)
retains one restricted backup through a synthetic hold, then reconciles
interrupted removal. External processors, other stores and physical erasure
remain outside this exercise.

## Audit coverage and availability

| Event family                       | Evidence owner and store                                   | Export policy                                                                                |
| ---------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Room approvals and work            | Room service and PostgreSQL events                         | Host-defined allowlist with operation reference, type, outcome, sequence and policy revision |
| Session                            | Session event sink                                         | Allowlisted event type and operation reference. Prompt, output and labels stay out           |
| External effect and reconciliation | Admission, grant and destination receipt owners            | Attempt reference, status and appropriate evidence digest. Payload and provider URL stay out |
| Collective telemetry               | Signed stream and independently protected monotonic anchor | Bounded verifiable bundle under the configured stream policy                                 |
| Other integration or Mesh events   | Host or adapter                                            | Inventory each emitter and sink before including it in a coverage claim                      |

The signed stream protects only the events it covers. See the
[telemetry storage contract](../../packages/audit-postgres/README.md) for
verification, delivery receipts and independent witness requirements.

The proposed host policy requires a durable audit receipt before sharing,
authorizing protected external effects, approving administrative changes,
changing retention, reopening a pause or closing reconciliation. Bind it to
the exact operation and policy revision. Use a stable idempotency identity
for each transition and a terminal record for its outcome. Acknowledgment
uncertainty blocks new protected attempts and holds in-flight operations for
reconciliation. Explicitly permitted low-risk reads can continue with an
outage marker and an evidence-gap report. Record last confirmed sequence,
outage start, resumed receipt and any missing interval. For external verification
check signer and expected starting checkpoint, distinguish identical repeats
from conflicts, and reject discontinuities before asserting coverage.

Emit fixed event shapes. Use opaque operation references and keep identity
linkage in restricted storage. An example that drops free text and direct
identifiers and refuses to advance before audit acknowledgment lives in the
[controls rehearsal](../../examples/enterprise-operations/).

## Pause and reconciliation

1. An authorized incident lead records scope, policy revision, requester and
   incident ID. Commit a newer inactive admission fence for each affected
   organization, connector or agent. Suspend independent ingress, timer,
   worker, standing-permission and notice delivery paths in the same scope.
2. Record fence commit and last admission time. An admission already committed
   may finish. Inventory work in flight and prove that displaced workers are
   stopped or fenced. Keep decisions and original operation identities.
3. Page outstanding admissions into a private queue keyed by tenant and effect.
   Include original attempt, age, owner, held amounts, evidence reference,
   decision and decision time. Use the original request digest and resolve
   authoritative destination evidence. A lookup miss leaves the case open with
   holds intact. A terminal negative receipt must show that the original
   attempt cannot apply later.
4. Reconcile admission and the grant using their original identities. After
   interruption repeat reconciliation, never dispatch. Close only when both
   stores agree and persist the decision under a single case ID.
5. An authorized operator verifies outstanding cases and the independent
   paths, then commits a new active epoch. Reevaluate policy and current
   authority for new work. Record reactivation time and keep historical
   decisions available to authorized readers.

The [action integration guide](../action-control/integration.md) documents
the underlying contracts. Qualify each connector version with concurrent
repetition, reuse of a key with altered content, stale resource version and a
lost response after commit. Test receipt correlation and read-only mode
separately. Destinations with unverified mutation semantics remain read-only
for this profile. The local tests exercise the adapter contracts and a synthetic
destination outcome. Each real connector needs its own conformance result.

## Recovery and rollout

Run the [restore rehearsal](../../examples/enterprise-operations/) to verify a
logical Room backup with an existing and a pending decision. Its RTO starts
at the end of synthetic writes to the source and ends after state verification
and a resumed task. Its RPO measures the age of the quiescent backup at that
point. It also counts a deliberately lost post-backup approval. It does not
exercise external grant, admission or connector stores.

For a deployment, add the actual checkpoint position, artifact versions, work
and outbox IDs, approved target digests, policy references, effect receipts and
the independent deletion ledger to the acceptance record. On restore, verify
these against authoritative external receipts, fence old workers and confirm
zero duplicate execution before enabling effects. Record elapsed time, missing
records by type, unknown outcomes and named sign-off.

During an upgrade, record the old and new application and schema versions per
store, supported reader/writer combinations, rollback compatibility and stop
criteria. Default to draining the affected scope unless the documented
migration and a rehearsal prove coexistence. Keep pending work identifiable,
pause admissions, run migrations separately, compare state and verify
readiness before reopening. Roll back application code only when compatible
with the installed schema. Restore an isolated pre-upgrade snapshot for
destructive schema reversals under the recovery gates above. See the existing
[Rooms deployment example](../../examples/rooms-api/) for migration, health
checks and process shutdown. Add external database topology and resource limits
during deployment qualification.

The [two-version rehearsal](../../examples/enterprise-operations/README.md#recover-pending-work-across-a-rooms-upgrade)
covers Rooms 020 to 021 with stopped old writers. The
[isolated deployment](../../examples/enterprise-operations/README.md#isolated-local-deployment)
uses preloaded containers, a separate migration step and a local model.

## Review worksheet

| Review area                                            | Rehearsal and required decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Private conversation, sharing and separation of duties | Test two users and an owner through read, search, delegation, background and revoked access. Show exact content, revision and resolved audience. Bind all three to a fresh decision and require reauthorization after any change. Standalone Action Approval tests verify separation of requester and approver and invalidation on a changed target. The shared application's UI and every retrieval path still need qualification.                                                                      |
| PostgreSQL isolation                                   | Separate schemas improve administrative inventory and targeted restore at the cost of migration fanout and per-schema lifecycle. Row policies keep one schema but require complete table and role policy coverage. Qualify either with least-privilege roles, pooled connection reuse across tenants, migration and restore tests before enabling support.                                                                                                                                               |
| Cost close                                             | Synthetic baseline in micros. Confirm 40, hold 20, and settle a hold of 30 at actual cost 35. Expect 75 confirmed and 20 held with new spend blocked by the overage. Late settlement of 20 goes to the original period, yielding 95 confirmed and zero held. A new rate applies to new operations only. Reconcile against a separate statement and record variance.                                                                                                                                      |
| Signals and event backlog                              | Monitor observation and wakeup occupancy, oldest pending age, and delivery or receipt utilization. Thresholds must leave enough space to drain during the worst observed outage. On saturation suspend new observations in the scope, export retained identities, prove a new consumer can resume at the checkpoint, and archive only acknowledged events after the configured retention period. Rehearse distinction between delivered and processed with duplicate delivery, interruption and cleanup. |
| Data portability                                       | Inventory archive format version, Room and object revisions, dependency manifests, audit verification material and required external references. Restore to a separate target with receivers disabled. Explicitly record unavailable content, excluded credentials and mappings, plus model compatibility and differences before trying a new model. Compare identities, counts and digests before and after.                                                                                            |
| Restricted network                                     | Preload packages, platform binaries, local model and fixtures. Deny internet access at runtime and record connection attempts during cold boot, failover, recovery and rotation. Separate connected preparation, updates and credential issuance. If the local model is unavailable, fail safely and keep remote fallback disabled.                                                                                                                                                                      |
| Owner departure                                        | Revoke owner access and invalidate future grants, wakes and sessions. Inventory scheduled work, memory and approvals. Transfer only shared material with receiving-owner acceptance and current authorization. Preserve historical decisions and verify denied reuse by the former owner or background worker.                                                                                                                                                                                           |

## Simulated procurement review

One local run on PostgreSQL 16.11 measured 743 ms to resume the draft and a
backup age of 78 ms. It recovered eight domain events and eight operational
events, lost the one deliberately unbacked approval, and resumed the draft
once without external effects. The fixture requires at most 60 seconds for
recovery, a backup age of at most 30 seconds and at most one missing approval.

| Question                                                          | Result for this dossier                                                                                                                             |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can we repeat a Room restore and continue approved work?          | Yes for the bounded PostgreSQL exercise. Record the deployment's backup interval, storage layout, worker topology and distinct recovery objectives. |
| Can a private report reach a staffed fallback?                    | GitHub private reports are enabled and have a designated owner. The fallback is deferred and the internal intake rehearsal remains pending.         |
| Do we know all subprocessors, retention and deletion commitments? | Pending provider selection and contracts. Complete the deployment inventory and validate its data flows.                                            |
| Can we price the selected topology or show license compliance?    | Pending the consumer lockfile, license inventory, provider terms and measured usage.                                                                |
| Does the evidence cover real deployment and operation?            | Pending application and connector qualification. The local exercises cover the synthetic paths described above.                                     |
