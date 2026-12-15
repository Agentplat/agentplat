# Changelog

Dates below are the UTC publication dates of the versioned `@agentplat/framework`
package. The [distribution history](docs/releases/stable-history.json) records
the source, publication method, workflow and available manifest digests.

## Unreleased

- Add local rehearsals for backup expiry, owner changes, recovery of pending
  Room tasks across upgrades and inference in an isolated Docker network.
- Compare the same synthetic purchase review with volatile and durable
  decision storage, including process exit before host acknowledgement.

- Exercise private conversation withdrawal across PostgreSQL backup, interrupted
  recovery and a second restore with row policies and separate schemas.
- Distinguish explicit task denial from draft replacement in the local Room
  review example. Add an offline consistency check for the walkthrough receipt.

- Document all supported pre-response error statuses in the Rooms HTTP profile,
  including upstream 502 errors and the optional event-stream handshake.
- Check published versions in the npm review example and deployment discovery
  documents. Add local model probes and Room read and coordination diagnostics.

## 1.12.0

2026-12-15 UTC · [Upgrade notes](docs/releases/1.12.0-distribution.md)

- Add `exportRoomV1` to project SDK Rooms onto the V1 schema while retaining SDK status and timestamps.

- Honor JSON mode in native Gemini GenerateContent and streaming requests. Report
  token limits as `length` and preserve the finish reason across trailing SSE
  usage events.

- Normalize Anthropic and Chat Completions finish reasons and surface truncated
  or failed SSE streams across the Anthropic, Gemini and Chat Completions
  adapters. Add generation-option declarations and opt-in strict validation.

- Add opt-in strict Room task output acceptance at the post-output boundary.
- Add portable multimodal chat input mapping and opt-in generation option
  validation against adapter declarations. Forward configured stop sequences.
- Add strict provider registration and explicit replacement for runtime and
  framework platform registries.

- Add optional model-specific Room context budgets, stable memory pages, and
  verifiable retrieval citations tied to immutable knowledge fragments.

- Identify Session provider attempts in turn events and reset partial output on
  fallback. Add optional per-attempt reservations against shared budget accounts,
  and use cache-aware, range-checked model pricing for the AgentPlat Planner.

- Bind MCP Runtime mutation keys to authorized requests and add opt-in durable
  recovery. Both MCP servers advertise their package version. MCP Docs now
  returns relevant examples, exact package export paths, revisioned search
  results and requirement recommendations that can abstain.

- Propagate tool cancellation and deadlines, preserve uncertain action effects
  for reconciliation, and expose Runner attempt context and opt-in Hub
  cancellation. Separate A2A request, stream and subscription time budgets.

- Add a dependency-aware `GET /ready` endpoint to the Rooms API example and
  use it as the Compose readiness check. `GET /health` remains the liveness check.

- Carry pending work across Temporal history rollover, support versioned activity
  retry profiles, and expose resumable, due-first PostgreSQL reconciliation pages.

- Add a read-only PostgreSQL migration readiness check for Agent Rooms and
  selected optional ledgers, available through `@agentplat/rooms-postgres` and
  the workspace `migrate:check` command.

- Page pending Planner Rooms in PostgreSQL, spread conflicting writes with
  bounded jitter, and retry failed notifications with persisted backoff while
  other destinations and Room work continue.

- Recheck Room task leases after startup and pre-step callbacks to prevent a
  superseded run from invoking its runtime.

- Add optional Room repository reads for cursor-based event pages, default task
  context and individual runs. PostgreSQL accepts existing event cursors and
  fetches current artifact versions for default task context.

- Preserve Room operational progress across retries, concurrent PostgreSQL
  commits and discovery pages. Migration 021 adds ordered sequence allocation,
  scoped backlog discovery and indexed lookup of affected plans. Workflow gate
  projections reuse retained wakeup receipts.

- Recover governed workflow starts from the initial receipt, preserve
  cancellation at operation saturation and reuse an ordered signal snapshot
  across wait stages. PostgreSQL migration 002 indexes receipts by process run.

- Serialize Agent Mesh outbox dependency insertion and permanent rejection in
  PostgreSQL, repair previously stranded descendants, and check the repository
  lease before each worker dispatch.

- Require durable reducer progress for Collective Sync readiness. Recover
  interrupted replay, bound per-session digest writes, transfer stable
  prefixes, and use canonical PostgreSQL stream lock order and byte limits.

- Add an opt-in enterprise Rooms HTTP profile with required actor identity and
  a profile-aware OpenAPI contract for message reads and execution sessions.

## 1.11.0

2026-12-12 UTC · [Upgrade notes](docs/releases/1.11.0-distribution.md)

- Add a Chrome Prompt API entry point to the Gemini adapter. The English
  [local chat example](examples/chrome-local-chat/) streams on-device Gemini Nano
  responses through AgentPlat without an inference backend.
- The Chrome Prompt API integration adds no SQL migrations.

## 1.10.0

2026-12-06 UTC · [Upgrade notes](docs/releases/1.10.0-distribution.md)

- Add opt-in AgentCore tools for scoped web reads and approved scripts, with a
  public example for AWS Browser and Code Interpreter.
- Review the personal-agent guide before enabling optional AWS tools.

## 1.9.0

2026-12-05 UTC · [Upgrade notes](docs/releases/1.9.0-distribution.md)

- Add governed Agent Room mail with explicit inbound acknowledgement and recovery
  of unacknowledged deliveries.
- Add confirmed standing permissions with owner-scoped PostgreSQL persistence.
- Add recoverable execution and settlement with durable receipts and reconciliation.
- Add the Amazon Bedrock Converse adapter and account for reported cache usage.
- Add bounded document text inputs and an explicit document question contract.

- Add tenant- and owner-isolated immutable object storage with lazy bucket
  provisioning, conditional writes and SHA-256 read verification.

- Add a grant-bound personal Gmail reader and opt-in private artifact bindings
  for a verified tenant, owner and agent.

- Add scoped read-only source tools with per-agent grants, content provenance and
  an offline browser adapter for rendering explicitly granted pages.
- Review the feature-specific storage and activation steps before enabling the optional profiles.

## 1.8.0

2026-11-13 UTC · [Upgrade notes](docs/releases/planner-initiatives-1.8.0.md)

- Bounded, host-authorized read-only Planner initiatives.
- Review initiative admission and the existing Planner CAS requirements before enabling the feature.

## 1.7.0

2026-11-12 UTC · [Upgrade notes](docs/releases/actor-private-rooms-1.7.0.md)

- Opt-in actor-private conversations and Room-shared artifacts.
- Apply the independent PostgreSQL conversation ledger before enabling actor-private conversations.

## 1.6.0

2026-11-12 UTC · [Upgrade notes](docs/releases/1.6.0-preparation.md)

- Add Groq and Mistral endpoint presets and explicit-endpoint Azure OpenAI /
  Microsoft Foundry and Amazon Bedrock Chat Completions presets to the existing
  model adapter. Add shared contract tests and an opt-in joint provider smoke
  command; Bedrock bearer authentication does not implement Converse or SigV4.
- This release adds no SQL migrations.

## 1.5.1

2026-11-03 UTC · [Upgrade notes](docs/releases/1.5.1-preparation.md)

- Planner recovery avoids redundant history writes for unchanged uncertain operations.
- This patch adds no SQL migrations.

## 1.5.0

2026-10-30 UTC · [Upgrade notes](docs/releases/1.5.0-distribution.md)

- Add shared periodic cost accounts, atomic total/category reservations and
  usage reconciliation across Planner and specialist calls, with workflow/evidence
  composition and persisted binding/fencing.
- Add revision-bound timestamp activations, prepared notices and a shared delivery
  outbox with adapter receipts and explicit uncertainty recovery. Memory and
  PostgreSQL adapters include an independent operations migration ledger.
  See [shared budgets and notices](docs/planner/shared-budgets-and-notices.md).

- Add indexed incremental-evidence receipts with atomic source checkpoints,
  fenced analysis, recoverable projections and payload compaction that retains
  deduplication identities.
- Add versioned Room situations and reviewed memory proposals. Accepted learning
  reuses the memory ledger; new PostgreSQL ledgers remain independent of Room
  migration 020. See [incremental follow-up](docs/planner/incremental-followup.md).

- Add opt-in native Room threads/replies, indexed message pages and selective
  task context, with PostgreSQL migration 020 and compatible legacy inputs.
- Preserve conversation identity through Planner delegation, workflow recovery
  and notifications; accept attributed external/timer events without granting
  owner authority. See [conversation adoption](docs/planner/conversations.md).

## 1.4.0

2026-10-23 UTC · [Upgrade notes](docs/releases/1.4.0-distribution.md)

- Room Planner, reviewed persistent memory and versioned artifacts.
- Apply Rooms 019 and workflows 001 for Planner. Configure optional memory and artifact ledgers separately.

## 1.3.0

2026-10-15 UTC · [Upgrade notes](docs/releases/1.3.0-preparation.md)

- Edge Runner Hub and portable Runner client.
- Review the optional Runner Hub lease persistence setup in the upgrade notes.

## 1.2.0

2026-09-30 UTC · [Upgrade notes](docs/releases/stable1-2-distribution-20260930.md)

- Opt-in standalone governed external actions.
- Apply optional action-control migrations explicitly when adopting the adapters.

## 1.1.0

2026-09-29 UTC · [Upgrade notes](docs/releases/stable1-1-distribution-20260929.md)

- Add opt-in instruction/purpose governance: owner controls, inceptions, signals,
  limits, cumulative budgets and qualified mission/outcome execution.
- Preserve legacy instruction definitions and digests. Add migrations 013–018,
  continuity/delegation, model replacement fences and progressive autonomy evidence.
- Include the optional `@agentplat/assessor-typesafe` Jev adapter in the coordinated
  66-package cohort. Jev is separately installed and is not a core dependency.
- Add the persistent support demo, adoption guidance and compatibility gates against
  the recorded stable 1.0.0 API/contracts; retain bounded evidence claims.
- Coordinate dependency/security updates, including Temporal 1.24.0, Hono 4.13.9,
  fast-uri 3.1.7, ip-address 10.5.1 and the locked Next.js 16.3.6 reference.

## 1.0.0

2026-09-22 UTC · [Upgrade notes](docs/releases/stable1-distribution-20260922.md)

- First coordinated stable cohort and public compatibility policy.
- Review the production guide and preview migration procedure before upgrading.

## 0.3.0-beta.10 — superseded before publication by 1.0.0

- Carries the Morphogenesis supersession APIs, compensation adapter, Room
  projection, fence timestamp recovery and persistent integration example from
  beta.9 into a fresh coordinated 65-package release.
- Uses the separately authorized release-level OIDC flow: exact prepared files,
  one protected GitHub approval, dependency-order publication and registry checks.
- No registry completion is claimed until all package signatures, bytes,
  provenance and consumers pass. `latest` is not promoted.

## 0.3.0-beta.9 — partially published; not a complete coordinated release

Three package versions were verified public during migration. Remaining staged
versions and the original artifact are preserved. This release was not announced
as complete; use a subsequently verified coordinated release for adoption.


- Add opt-in Morphogenesis supersession admission and terminal cleanup receipts,
  retaining stable owner operation identities and the accepted morphology head.
- Add a workflow compensation adapter and authority-neutral Room projection.
- Preserve original fence timestamps during delayed owner reconciliation.
- Add a runnable PostgreSQL Room/Team/Work example, contract tests and bounded
  TLA+ model. Publish paper v0.5 with separate adversarial admission evidence.
- All 65 packages move together; npm `next` distribution requires the existing
  protected release workflow and human staged-package approval. No `latest`
  promotion or production-reliability claim is part of this change.

## 0.3.0-beta.8 — published 2026-09-14 (UTC)

All 65 public packages are available under `next`; `latest` was not promoted.
Registry integrity, signatures, provenance and all three clean consumers passed.
See [the distribution record](docs/releases/beta8-distribution-20260914.md).

- Reconciled pending dependency updates, including TypeScript 7, PostgreSQL,
  MCP, OpenAI Agents, Temporal and the Next.js reference example. Explicit Node
  type inclusion preserves server-adapter compilation with TypeScript 7.
  Release syntax audits use the Babel parser instead of the removed TypeScript
  compiler API, retaining fail-closed import and declaration checks.
- Added a distinct local Morphogenesis coverage profile and documented the
  deferred distributed staging and long-duration validation obligations.

- Added trace-derived convergence metrics and an explicit diagnostic role-decision
  horizon. Ordinary closed-loop execution defaults are unchanged; repeated
  observations do not establish independent executions or empirical convergence.

## 0.3.0-beta.7 — published 2026-09-09

All 65 public packages are available under `next`; `latest` was not promoted.
See [the distribution record](docs/releases/beta7-distribution-20260909.md).
The entries below retain the preparation history and its original evidence boundaries.

- Added opt-in A2A 1.0 JSON-RPC interoperability and a shared, tenant-scoped
  Agent Registry with PostgreSQL CAS persistence. Agent Room, Agent Mesh and
  Agent Morphogenesis bridges preserve their existing execution owners.
  Added bidirectional agent/team examples, official SDK interoperability tests,
  real PostgreSQL recovery tests and an isolated packed-package consumer check.
  The source catalog includes the complete three-package additive A2A group
  (65 packages); no npm publication or operational qualification is implied.

- Prepared the coordinated 62-package `0.3.0-beta.7` release candidate because
  the partially published Beta 6 cohort cannot replace immutable npm contents.
  Added a read-only distribution readiness check and aligned the main CI build
  toolchain with the release workflow. Publication remains gated by the exact
  artifact review, first-package registration and staged 2FA approval.

- Added progressive adoption guides, a component maturity reference and a
  guided proposal API demo with human revision, real process recovery and
  explicit protected-action checks. Existing library defaults remain unchanged.
- Added adoption documentation/integration verification and an external
  developer pilot protocol; participant validation remains pending.

- Added the opt-in `@agentplat/collective-runtime/morphogenesis` future-baseline
  surface for bounded morphology observation, exact proposals, policy-selected
  human/agent/collective decisions, catalog-backed lifecycle composition,
  successor Team and individual Work activation, causal continuity, morphology
  epochs, authority fencing, detach/retirement, budget release and auditable
  receipts through Governed Durable Workflows.
- Added Collective Host, Collective Agreement, Agent Room/Mesh, PostgreSQL,
  Temporal and signed telemetry compositions plus a runnable reference example
  covering recruit-existing, catalog creation and crash reconciliation.
- Fixed dormant Workflow compensation stages incorrectly failing successful
  normal runs and normalized absent agent enrollment phases before reserving a
  governed membership effect.
- Added Agent Morphogenesis V2–V8 source capabilities: advanced topology and
  synthesized profiles, governed strategy adaptation and synthesis, collective
  evidence exchange, Agent Genesis, organizational evolution and constitutional
  continuity. These capabilities remain opt-in and authority-neutral until
  composed through their existing subsystem owners.
- Added PostgreSQL CAS/witness stores, Agent Rooms/Agent Mesh projections,
  adversarial simulations, canary lifecycles, fork isolation, reverse
  compensation, model-checking receipts and reference examples for the new
  Morphogenesis surfaces. Operational effectiveness remains outside the source
  claim boundary.

## 0.3.0-beta.5 - 2026-08-21

- Added provider-neutral Agent Room message routing with deterministic explicit
  participant references, an optional constrained router, a declared default
  participant and an `AgentRoomCoordinator` that operates only on persisted
  messages in active Rooms. Routing selects eligible participants but grants no
  task, tool or effect authority.
- Added backward-compatible cursor pagination for Agent Room events through
  `RoomService.listEventPage` and the existing Rooms API event route.
- Added opt-in revisioned Agent Room execution sessions with compare-and-set
  persistence, idempotent human-in-the-loop run interventions, terminal run
  reconciliation and same-task recovery bound to a failed predecessor.
- Added leased intervention dispatch at `pre_step`, `post_output` and
  `pre_action` checkpoints, stable retry idempotency, a cognitive Runtime V2
  adapter with authority/role bindings, durable execution-session events, REST
  commands and an optional versioned SSE event stream.
- Added a tenant-scoped Agent Definition Registry with stable identities,
  immutable content-addressed revisions, CAS lifecycle transitions across
  `draft`, `published` and `deprecated`, execution-session binding, REST routes
  and a PostgreSQL V3 persistence adapter.
- Added durable AgentPlat Handoff for Agent Rooms with explicit target
  acceptance, exact agent-revision bindings, bounded Room context, monotonic
  authority, depth/cycle guards, target-run reconciliation, predecessor-bound
  recovery, REST routes and a PostgreSQL V4 CAS store.
- Added an opt-in durable Agent Room coordination loop with a revisioned inbox,
  message routing, accepted-Handoff dispatch, stable operation IDs, bounded
  worker leases, retry fencing, outcome reconciliation and a PostgreSQL V5 CAS
  store.
- Added the default Agent Room coordination execution adapter with
  deterministic task identity, published revision selection, policy-checked
  Room runs, pre-provider execution-session/Handoff binding, terminal
  reconciliation and replay-safe reuse of completed tasks and runs.
- Added provider-neutral Runtime checkpoints and checkpoint-aware Agent Room
  execution across `pre_step`, `post_output` and provider-enforced
  `pre_action`, including durable intervention draining and opt-in fail-closed
  refusal of protected tasks on non-conforming providers.
- Added durable human contribution requests with permissions, assignment,
  dependencies, deadlines, structured completion, coordination resumption,
  provider-neutral work-management delivery contracts and PostgreSQL V6
  persistence.
- Added the operational Work Management delivery runtime with idempotent
  enqueue, leased CAS dispatch, provider lookup recovery, revision updates,
  exponential backoff, attempt bounds, queue metrics, retry REST routes and a
  deterministic local provider.
- Added immutable content-addressed knowledge bundles, PostgreSQL V7
  persistence and standard Agent Room tool bridges for revision-authorized
  knowledge reads, scoped memory and versioned artifact emission with
  provenance.
- Expanded the PostgreSQL Agent Room reference application with an integrated
  deterministic end-to-end scenario and a two-process expired-lease recovery
  scenario that preserves stable coordination operation identity.
- Added a unified Agent Room live view with a composite multi-source cursor and
  SSE, plus durable classified/redacted coordination failures with bounded
  exponential retry and stable operation identity.
- Added typed Agent Room plan materialization with predecessor-bound replanning,
  PostgreSQL V8 state, and revisioned participant membership with routing and
  Handoff eligibility plus PostgreSQL V9 persistence.
- Added the optional `@agentplat/rooms-temporal` workflow adapter and the real
  OAuth-backed `@agentplat/work-management-asana` provider using Asana Custom
  External Data for crash-safe stable identity lookup.
- Connected persisted human and agent messages to the coordination inbox in
  the same repository transaction, removing application-level manual enqueue
  while retaining an explicit opt-in service boundary.
- Added `AgentRoomCoordinationWorker` with Room-scoped discovery, bounded
  concurrency, wakeup, lease heartbeat renewal, classified retries, metrics
  and graceful drain, plus multiprocess recovery scenarios over PostgreSQL.
- Bound Temporal activities to the canonical Agent Room coordination runtime
  and durable store, with a real-server scenario covering signals, worker
  restart and history rollover through `continueAsNew`.
- Added typed tool-to-Handoff proposals and an idempotent operational projector
  that coordinates accepted Handoffs while preserving Room and Handoff policy
  authority.
- Made Planner materialization progressive across dependency-complete agent
  tasks, human contributions, approvals and Handoffs, with event-driven step
  reconciliation and terminal completion or failure.
- Added automatic Room-scoped discovery of execution sessions, Handoffs,
  plans, human contributions, memberships and deliveries in AgentRoom LiveView
  and SSE without requiring client-supplied projection identifiers.
- Added PostgreSQL V10 transactional operational events across Room,
  coordination, execution sessions, Handoffs, plans, memberships,
  contributions and deliveries, plus V11 durable projection checkpoints.
- Added the Agent Room operational-boundary ADR, the PostgreSQL V1–V11
  migration guide and a final requirement-by-requirement evidence record.

## 0.3.0-beta.4 - 2026-08-17

- Added the provider-neutral governed collective runtime facade, which composes
  observation, partition policy, topology, strategy selection, approval,
  inference, effect and forensic phases into one receipt-producing mission
  cycle. The facade is exposed through
  `@agentplat/collective-runtime/governed-collective-runtime`.
- Added durable CAS state, epoch fences, causal receipts and idempotency
  ledger ports through
  `@agentplat/collective-runtime/durable-runtime-state`, with an in-memory
  implementation for local development and deterministic simulations.
- Added public reference documentation and a minimal runnable example for
  starting, pausing, resuming and safely stopping a governed runtime.

- Added opt-in Capability-State Fusion V1 with content-free local projections
  across Trust, role coherence, capacity, sparse reachability and recovery;
  canonical decisions, durable anti-rollback heads and fail-closed CAS runtime.
- Connected the optional fusion port to productive peer offer, bid, award,
  acceptance/execution and certified-recovery candidate paths without changing
  existing selection rules or granting authority.
- Added the opt-in `@agentplat/mesh/overlay` sparse collective runtime with
  closed 500/5,000/100,000-peer profiles, deterministic `O(log N)` active and
  reserve views, revision-bound neighbor recovery, digest-only incremental
  dissemination, hop/deduplication limits and exact local interaction quotas.
- Bound progressive scale execution tiers to the production overlay without
  changing existing V1 campaign, topology, plan, result or report artifacts.
- Added opt-in Continuous Role Alignment contracts and a deterministic
  longitudinal reducer with bounded coherence windows, recovery hysteresis,
  context challenges, role reinforcement, pause, realignment and protected
  action denial.
- Added a provider-neutral Portable Agent controller with exact assessor
  bindings, revision-checked persistence and checkpoint-transfer-bound handoff
  continuity that preserves adverse control history across executors.
- Added the opt-in Beta 3 resilient closed-loop reference surface: strict
  fault-plan, resilience-result and campaign-evidence contracts bind a nominal
  definition, bounded epochs, scheduled/injected/observed fault evidence and
  stale-result rejections without changing the nominal runner.
- Added bounded causal replanning that requires an explicit trigger observation
  and exact predecessor head before recording a successor and projecting its
  new Work identity through the planning reducer.
- Added a deterministic six-family fault matrix for capability withdrawal,
  assignment decline, peer crash/resume, directed partition and heal. Focused
  conformance routes withdrawal and decline/reoffer through real Mesh reducers;
  transport faults remain simulator-driver events. The resilient runner uses a
  construction-bound registered port tied to the nominal mission state and
  validates exact times, targets, links and causal trace triggers.
- Added certificate-backed replacement assignment, epoch-two checkpoint resume,
  stale epoch-one progress/result fencing and a construction-bound finalizer
  that emits `work.result` only after a provenance-bound committed effect
  receipt. Stale evidence retains the rejected signed envelope and protected
  actions must occur within the recovered lease's absolute time window.
- Added a construction-fair adaptive/centralized resilience reference campaign
  with shared policy identity, environment/monitor/matrix parity and exact
  replay checks over resilience, trace, boundary-evidence and effective fault
  records. Durable restart, deployment and the statistical campaign remain
  later milestones.

## 0.3.0-alpha.4 - 2026-07-31

- Added the provider-neutral `@agentplat/trust` package with strict canonical
  contracts for scoped Claims, Attestations, Challenges and Retractions,
  content-bound relationships, immutable state and protected snapshots.
- Added policy-bound deterministic Fusion, multidimensional Trust Profiles,
  decay and uncertainty, exact eligibility templates, contradiction,
  quarantine review, recovery and reactivation without global-reputation or
  universal-truth claims.
- Added authenticated Mesh Evidence normalization and ingress, causal authority
  retention, redacted observations and opt-in state-backed capability filtering
  that cannot create peers, assignments, awards, leases, epochs or fences.
- Added content-free Inference Control outcome conversion and opt-in model,
  Action and Message Trust gates using opaque restored runtimes, exact current
  rollback anchors, dependency heads and base implementation bindings.
- Preserved Alpha 1/2/3 defaults, fixtures, snapshots and direct call paths;
  Framework neither depends on nor re-exports Trust.
- Extended release verification to exactly 30 coordinated packages, an Alpha 4
  cohort sentinel, clean Trust tarball and exact-version registry consumers,
  public terminology audits and independent zero-P0/P1 reviews.

## 0.3.0-alpha.3 - 2026-07-31

- Added the opt-in `@agentplat/inference-control` package with browser-safe
  canonical JSON, domain-separated SHA-256 digests, closed validation,
  immutable context provenance, policy records, construction-bound capability
  negotiation, normalized assessments, strict snapshots and a pure reducer.
- Added explicit controlled Model and Runtime executors with canonical
  separation of trusted instructions from untrusted data, buffered and
  incremental release modes, provider terminal normalization and stateful
  controlled-SSE validation.
- Added single-use local Action Grant and outbound-message gateways with exact
  action/content binding, authority-generation checks, atomic reservation,
  idempotency retention, irreversible logical time, crash fencing and
  downstream-atomic fencing requirements for coordinated effects.
- Added bounded diagnostics and non-restorable redacted evidence projections;
  telemetry is best-effort and never authorizes or reverses a decision.
- Extended release verification to exactly 29 coordinated packages, five
  inference-control entrypoints, packed declaration compilation, a dedicated
  tarball scenario, an exact-version registry consumer and Alpha 1/Alpha 2
  compatibility sentinels.
- Added the Alpha 3 implementation plan, threat model, acceptance contract and
  independent architecture, security and release review record. Durable
  distributed ledgers and evidence fusion remain explicitly deferred.

## 0.3.0-alpha.2 - 2026-07-31

- Added the detailed Agent Mesh Alpha 2 allocation and recovery implementation
  plan, evidence-based acceptance checklist and supporting industry glossary.
- Added the first Alpha 2 protocol-contract slice for bounded Peer Cards,
  departure records, capability advertisements and withdrawals, including
  public fixtures and compile-time contracts.
- Added closed, bounded Alpha 2 Objective announce, revise and cancel
  contracts, fixtures and verification coverage. These records remain
  unsupported at the Mesh runtime boundary pending reducers and authorization
  state.
- Added closed, bounded Alpha 2 Work Offer and Work Bid contracts, fixtures and
  verification coverage. These records remain unsupported at the Mesh runtime
  boundary pending reducers and authorization state.
- Added closed, bounded Alpha 2 Work Award, Work Accept and Work Decline
  contracts, fixtures and verification coverage. These records remain
  unsupported at the Mesh runtime boundary pending reducers and authorization
  state.
- Added closed, bounded Alpha 2 Work Progress, Work Checkpoint, Work Result,
  Work Release and Work Cancel contracts with structural lease and assignment
  bindings.
- Added closed, bounded Alpha 2 Lease Renewal, Lease Takeover Proposal, Lease
  Vote and Lease Certificate contracts with stable causal records.
- Added the additive `@agentplat/mesh/coordination` runtime foundation with
  strict schema-versioned snapshots, hard local bounds, redacted domain-record
  metadata, generation-fenced trusted timer evaluation and fail-closed journal
  capacity, while preserving the Alpha 1 state, input and effect contracts.
- Added the first Increment 2 runtime slice with separately restorable
  Objective and locally owned Work Item projections, provisioned issuer
  authority, causal Objective revision and cancellation, immutable Work Item
  revision, stable generation-fenced deadlines, terminal states, strict
  Objective-scoped restoration bindings, bounded retained signed-document and
  policy history, signed cancellation evidence, canonical SHA-256 verification,
  historical ID conflict rejection, nanosecond-precise deadline conversion and
  bounded fail-closed commands. Allocation remains pending.
- Added the independently restorable discovery projection for admitted Peer
  Card heads, bounded partial views and expiring capability self-claims,
  including causal refresh/withdrawal, deterministic expiry and eviction, pure
  matching reason codes and local topic-recipient selection.
- Added the authenticated discovery inbound boundary with strict contextual
  validation, local signature/key verification, admission and instance
  authority, non-evictable replay windows, retained message IDs and atomic
  composition with the coordination and discovery projections.
- Added the additive, bounded in-memory coordination topic driver. It snapshots
  recipients only from the sender's local active Peer View, copies each exact
  signed envelope into an atomic bounded FIFO queue, and invokes only the
  construction-bound receiver clock and inbound processor. It is a local route
  table, not membership or a delivery oracle: it provides no global fanout,
  implicit forwarding, complete membership view or durability guarantee.
- Added authenticated Objective ingress that shares discovery replay and
  retained-message-ID security state, composes four immutable identity-aligned
  runtime snapshots, and orders context, cryptographic verification, exact
  admission and issuer authority, replay accounting, then Objective domain
  evaluation. Discovery-only clock advances use an ephemeral aligned Objective
  view. Domain rejections after replay retain security accounting without
  mutating the Objective projection.
- Added the bounded in-memory Objective topic driver with sender-local active
  view selection, exact-instance route snapshots, atomic FIFO queue admission,
  coarse public receipts and local diagnostics. It provides no forwarding,
  global membership knowledge or durability.
- Added the first allocation runtime slice with recipient-specific prepared
  Work Offer envelopes, immediate Objective budget reservation, verified
  causal Bid revisions, bounded signed evidence, pure deterministic selection
  and generation-fenced bid-deadline release.
- Added the owner-side allocation award and response slice: a prepared direct
  signed Award for the deterministic current bid, atomic early bid-window
  closure, verified causal Accept/Decline handling, exclusive acceptance
  deadline and exactly-once reserved-to-committed or released Objective budget
  accounting, plus causal monotonic later offer attempts.
- Added the complementary assignee-side allocation handshake and authenticated
  allocation ingress: policy-bound direct Offer intake, locally prepared causal
  Bids, verified Award intake, exclusive response timers, signed Accept/Decline
  dispatch, immutable causal reoffers and one bounded local assignment
  authority per Work epoch. A terminal Award consumes its epoch; the initial
  reducer does not reuse it with a different token. Lease renewal remains
  pending at this point in the changelog.
- Added the bounded Allocation execution lifecycle for `work.progress`,
  `work.checkpoint`, `work.result`, `work.release` and `work.cancel`.
  Authenticated inbound and locally prepared records enforce exact assignment
  authority, fencing token, causality, sequencing and current-lease/Work
  deadlines; terminal heads preserve committed-budget accounting.
- Added bounded stateful Lease Renewal and deterministic Lease Expiry. Accepted
  assignments create sequence-zero lease heads and generation-fenced timers;
  renewal preserves assignee, epoch and token, forms one exact causal chain,
  obeys Objective duration/count and Work bounds, replaces timer generations
  atomically and retains immutable signed evidence. Release/cancel follow the
  latest renewal causal head, while owner close remains possible after expiry.
  Strict restore re-derives renewal and historical execution deadlines with
  bounded derived initial lease heads and timers.
- Added certified Allocation recovery: bounded recipient-specific proposals,
  votes and certificates, majority witness validation, stable next-epoch
  fencing, owner-issued recovery award and acceptance, and checkpoint resume.
  Recovery reuses the committed reservation without double charging; the first
  replacement checkpoint names the retained checkpoint and increments its
  sequence. Local commands prove exact fanout, while received envelopes prove
  only their own verifiable direct causation. Allocation snapshots now use
  schema version 6 and migrate versions 1–5. If the owner is unavailable, the
  certificate fences stale work but does not activate a replacement.
- Added closed, bounded and versioned deterministic fault plans for peer
  crash/resume, named message loss, duplication, delay, reorder, directed
  partition/heal and peer-local clock offsets. Fault state, topology, queue,
  PRNG substreams and outbound allocators now participate in strict
  schema-version-2 snapshots, restore validation, trace digests and replay
  divergence reporting.
- Added a generic production-reducer scenario runner and the nine Alpha 2
  resilience scenarios for partial-view allocation, false claims, lost
  deadlines, duplicate/reorder equivalence, checkpoint recovery, minority
  partition fencing, insufficient quorum, owner unavailability and controlled
  replay divergence. A recovered terminal epoch may retain an older execution
  head only when a valid fence strictly supersedes its epoch, authority and
  token.
- Added Allocation ingress coverage for revoked and expired keys, closed
  redacted Mesh diagnostic coverage and an executable documentation contract
  that distinguishes signature integrity/authentication from confidentiality
  or truth.

## 0.3.0-alpha.1 - 2026-07-30

- Added a canonical public package catalog shared by release verification,
  versioning, package smoke tests and publishing.
- Added Agent Mesh architecture decisions, glossary, protocol v0 design, threat
  model, compatibility policy and staged release plan.
- Added strict bounded parsing, deterministic JSON canonicalization,
  closed-schema validation and structural conformance fixtures to
  `@agentplat/mesh-protocol`.
- Added canonical SHA-256 digests, Ed25519 signing and verification, bounded
  static key resolution and public verification fixtures to
  `@agentplat/mesh-crypto`.
- Added the immutable Alpha 1 peer reducer and inbound coordinator with
  preprovisioned admission, bounded replay, message idempotency and causal
  liveness effects to `@agentplat/mesh`, including prepare-before-deliver
  outbound handling and monotonic logical time.
- Added the signed in-memory loopback driver and deterministic Mesh simulation
  kernel with composite routing, bounded queues, serialized peer transitions,
  seeded scheduling, chained trace digests and replay divergence reporting.
- Extended tarball verification with registry-compatible internal dependency
  ranges, packed TypeScript declaration compilation and a signed three-peer
  loopback and replay consumer installed exclusively from local tarballs.
- Expanded the public audit to the complete checkout, built output and exact
  package tarballs. Releases require a non-empty terminology denylist that
  remains outside the repository.
- Hardened interrupted-release recovery with authenticated registry downloads,
  pinned public-registry operations, strict extracted-tree and package metadata
  comparison, and fail-closed cleanup of stale staging tags.
- Batched missing-package uploads ahead of bounded online registry verification
  under one shared deadline so first-publication visibility converges in
  parallel before promotion.

## 0.2.0-beta.11 - 2026-07-16

- Added `@agentplat/postgres` with verified-pool health, strict multi-schema
  identifiers, application-scoped migration versions/checksums and guarded
  one-version rollback.
- Added `@agentplat/audit-postgres` for append-only Audit and Session event
  persistence without installing Agent Rooms.
- Added `@agentplat/sessions-redis`; owner leases and pub/sub route cooperative
  stops while AbortController stays in the process that owns the live stream.
- Added atomic `promoteSessionToRoom` materialization of Session
  speakers/transcripts through existing Room participants and messages with
  source provenance.
- Added an RDS/Aurora BYOI guide and ECS/Fargate migration-gate example that do
  not require DynamoDB.

## 0.2.0-beta.8 - 2026-07-15

- Added `@agentplat/sessions/http` with a replaceable live-session registry,
  registered SSE response helper and Fetch stop handler for cooperative stop.
- Added controller history export, client `stop()`, incremental metrics, dynamic
  speaker DTOs and a runnable Next.js abort/stop/continue/audit example.

## 0.2.0-beta.7 - 2026-07-15

- Added browser-safe `@agentplat/framework/browser` session stream controller,
  explicit SSE envelope conversion, richer UI reducer state and configurable
  live/mock session platforms.
- Added local memory/console audit sink factories and documented hard abort,
  cooperative stop and resume-from-history recipes.

## 0.2.0-beta.6 - 2026-07-15

- Added `AgentPlat.configure`, a reusable declarative facade with run,
  prompt, streaming and multi-agent session APIs.

## 0.2.0-beta.5 - 2026-07-15

- Added `AgentPlat.ask`, a facade-only prompt-to-text API with portable LLM
  provider presets and no runtime or adapter setup.

## 0.2.0-beta.4 - 2026-07-15

- Added SDK-free `chatModel` presets for OpenAI, Gemini, Ollama, OpenRouter
  and explicitly configured Chat Completions-compatible endpoints.

## 0.2.0-beta.3 - 2026-07-15

- Added a runnable Next.js App Router multi-agent SSE reference with browser
  cancellation and reducer-backed UI state.
- Added `subscribeAgentSse`, `createSessionEventReducer`, persona turn-input
  helpers and dependency-free session metrics.
- Added optional append-only session event sinks, including redacted audit sink
  integration with explicit best-effort or required failure behavior.
- Added neutral multi-platform runtime/framework registration and validation.
- Added session and turn timeouts plus cooperative between-turn stop control.
- Documented npm preview release channels and promotion expectations.

## 0.2.0-beta.2 - 2026-07-14

- Added `@agentplat/sessions` with deterministic multi-agent rounds, bounded
  history, stopping rules, typed orchestration events and usage aggregation.
- Added client-side SSE parsing and a Next.js App Router response helper that
  propagates `request.signal` to model execution.
- Re-exported runtime, session and SSE contract types from `@agentplat/framework`.
- Preserved normalized provider usage, finish reason, model and latency in
  completed runtime and composed session events.
- Added per-agent response and event tapes to `@agentplat/runtime-mock` for
  deterministic multi-speaker tests.

## 0.2.0-beta.1 - 2026-07-14

- Added `@agentplat/model`, a provider-neutral direct model generation and streaming contract below the agent runtime layer.
- Added `@agentplat/model-openai-compatible`, a dependency-light Chat Completions adapter for OpenAI-compatible HTTP servers.
- Added `@agentplat/framework` with `createAgentplat`, ephemeral `quickRun`, streaming and optional Agent Room service composition.
- Added `@agentplat/streaming` with versioned SSE envelopes for Fetch-compatible and Express-style HTTP responses.
- Extended `@agentplat/runtime-mock` with ordered responses, scripted stream events, token chunks, delays and deterministic failures.
- Added `@agentplat/rooms`, the infrastructure-neutral Agent Room domain with subrooms, participants, messages, tasks, versioned artifacts, approvals, policies, scoped memory, bounded context and durable events.
- Added `@agentplat/rooms-postgres`, including tenant-qualified persistence, transactional event storage and public PostgreSQL migrations.
- Added `@agentplat/rooms-api`, an injectable Hono API with trusted-header development tenancy and replaceable authentication.
- Added `@agentplat/runtime-mock` for deterministic, network-free Room execution.
- Added a Docker Compose reference application and end-to-end Room lifecycle demo under `examples/rooms-api`.

## 0.1.0

Initial developer preview of the public AgentPlat open source:

- Provider-neutral runtime contracts and executable dispatch.
- OpenAI Agents SDK provider with execution-scoped credentials.
- Local auth, tools, memory, workflows, events and audit adapters.
- MCP contracts, release verification and isolated package smoke tests.
