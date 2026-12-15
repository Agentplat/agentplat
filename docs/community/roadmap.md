# Community roadmap and maintenance portfolio

**Draft for owner review.** Horizons and roles are planning proposals. The
[governance draft](../../GOVERNANCE.md) describes review and appointment.
Review the list quarterly, record new decisions and preserve prior outcomes.

| Horizon | Priority | Proposed lead | Exit criterion | Recurring work | Decision reference |
| --- | --- | --- | --- | --- | --- |
| Now | Contributor intake and first tasks | Community steward | Confirm the issue chooser and PR template with an account without write access, then try a first-task PR with an external contributor. | Form upkeep, triage and mentorship. | [First contribution guide](first-contributions.md) |
| Now | Continuity and exception records | Project owner | Confirm role holders and run a staffed handoff; review one exact exception trace. | Coverage changes, quarterly review and evidence retention. | [Governance draft](../../GOVERNANCE.md) |
| Now | Resolve the experimental pilot decisions | Rooms and research maintainers | Record an outcome and evidence links for each open pilot by the review date. | Example recovery checks or evaluation harness upkeep. | [Pilot register](#pilot-register) |
| Next | Adoption and maintenance reporting | Community steward | Publish an approved quarter with sourced counts, coverage and unknowns. | Collect opt-in evidence, validate counts and redact reports. | [Maintenance report](maintenance.md) |
| Next | External extension intake | Community and area maintainers | Review one opt-in submission and test archival of a synthetic entry. | Recheck licensing links, compatibility and availability each quarter. | [Index criteria](extensions.md) |
| In study | Two work-management projection profiles | Rooms maintainer | Interview five teams, document the choice of two destinations and qualify both via the shared contract. | Vendor API drift, recovery tests, data disclosure review and docs. | [Connector evaluation](connectors.md) |
| In study | Module portfolio changes | Project owner and area maintainers | Review each module against the criteria below and record a disposition. | Track compatibility, migration, release and on-call work. | [Stability policy](../stability.md) |

The decision reference points to the proposal or the contract that constrains
it. Link an issue, ADR, or dated review entry when a decision is made.

## Pilot register

Public PR state checked on 2026-12-12. Proposed review date for both pilots:
2027-01-15. The lead confirms or revises the date at adoption and records any
deferral with a reason and next date.

| Pilot | Status and pending decision | Evidence before a decision | Proposed lead |
| --- | --- | --- | --- |
| [Interactive proposal review](https://github.com/Agentplat/agentplat/pull/258) | Open. Admit as an opt-in example, revise its scope, or close. | Recheck the current head against the current base. Link required CI and reproduce revision-bound approval, reconnect, and local API and database recovery. Record the example's evidence scope and its upkeep. | Rooms maintainer |
| [Native multi-agent comparison](https://github.com/Agentplat/agentplat/pull/181) | Open draft. Keep as methodology, revise the gate, or close. | Verify original positive and negative controls on the specified platform and require protocol success at the pilot gate. Document any missing native or streaming coverage. Further experimental runs need separately approved resources. | Research maintainer |

Append each resolution with date, reviewer, source revision, tested scope,
evidence links, reason and chosen disposition. Link any successor PR or ADR.
The PR descriptions are author-reported evidence until independently checked.

## Deferred or declined proposals

Proposed for review: defer production connector implementations until there is
demand evidence and a maintainer. Decline changes that introduce a second
approval authority in an external work system. Reconsider a deferral when its
evidence gate is satisfied. Record finalized decisions with date, reason,
reviewer, source and any reconsideration trigger.

## Module portfolio

Use the [package catalog](../capability-catalog.md) and the
[canonical package inventory](../../config/public-packages.json) to create one
record per workspace module, including unpublished entries. Add a record for
separately governed opt-in profiles within a package if they carry distinct
operating costs. The following draft assignments use the [governance map](../../GOVERNANCE.md#proposed-roles-and-coverage).
Names in the table are the suffixes of `@agentplat/*` package names. Each
module needs its own quarterly cost and decision record. Measured costs and
named assignments are pending.

| Modules | Proposed primary | Main cost to estimate | Continuity evidence |
| --- | --- | --- | --- |
| `auth`, `autonomy`, `autonomy-postgres`, `core`, `events`, `framework`, `mcp`, `mcp-docs`, `mcp-runtime`, `memory`, `postgres`, `runner`, `runner-hub`, `runtime`, `runtime-mock`, `sessions`, `sessions-redis`, `streaming`, `tools` | Runtime maintainer | Consumer and persistence compatibility, transport support, and integration fixtures. | Public consumer plus the affected control or recovery test. |
| `model`, `model-anthropic`, `model-bedrock`, `model-gemini`, `model-openai-compatible`, `provider-openai` | Runtime maintainer | Provider SDK evolution, streaming behavior, and fixture upkeep. | Deterministic contract check and adopter demand for specialized adapters. |
| `a2a`, `agent-registry`, `agent-registry-postgres`, `artifacts`, `artifacts-postgres`, `audit`, `audit-postgres`, `interop`, `interop-postgres`, `planning-artifacts`, `planning-artifacts-postgres`, `rooms`, `rooms-api`, `rooms-mesh`, `rooms-postgres`, `rooms-temporal`, `work-management-asana` | Rooms maintainer | State migrations, protocol drift, connector recovery, and guidance. | Public consumer and a scoped replay, recovery or integration check. |
| `workflows`, `workflows-conformance`, `workflows-postgres`, `workflows-rooms`, `workflows-temporal` | Rooms maintainer | Durable execution contract, migration coverage and engine compatibility. | Conformance plus runner or Room recovery for the affected adapter. |
| `assessor-typesafe`, `collective-control`, `collective-control-postgres`, `collective-host`, `collective-host-postgres`, `collective-membership`, `collective-membership-postgres`, `collective-planning`, `collective-quorum`, `collective-quorum-postgres`, `collective-runtime`, `collective-sync`, `collective-sync-postgres`, `inference-control`, `trust` | Collective maintainer | Contract and evidence upkeep, persistence and coordinated control tests. | Relevant conformance plus an adopter need or a reproducible research question. |
| `mesh`, `mesh-conformance`, `mesh-crypto`, `mesh-http`, `mesh-postgres`, `mesh-protocol`, `mesh-sim`, `mesh-sim-local`, `mesh-sim-postgres` | Collective maintainer | Mixed-version protocol fixtures, transport and persistence validation, and simulator upkeep. | Protocol and mixed-version conformance, or maintained simulator evidence with explicit limits. |

At each review, compare this table against the canonical inventory. Assign new
rows and resolve cross-area ownership before approving the review. Give each
module the secondary role from the governance map until named coverage is
confirmed.

| Review field | Fill for each module |
| --- | --- |
| Identity | Package or profile, exact release or source revision, public exports and maturity evidence links. |
| Coverage | Primary and secondary role holders, affected adapter maintainers, and last handoff date. |
| Cost | Hours spent last quarter and estimated next quarter, with CI, migration, upstream drift, support and documented dependencies. Mark unmeasured fields unknown. |
| Continuity | Evidence of demand, applicable consumer or conformance check, and ability to sustain verification. |
| Disposition | Stabilize, keep experimental or propose deprecation, with reason, decision link and review date. |
| Transition | For deprecation, record the replacement, migration demonstration, announcement version and earliest removal release or review date. |

Stabilization requires a supported contract, reproducible verification, adopter
need and staffed coverage. Keep an experimental profile while its hypothesis,
owner and evidence checkpoint remain meaningful. Propose deprecation when
ongoing cost, missing demand or a viable replacement warrants it. Existing
public 1.x exports follow the [stability policy](../stability.md), including
experimental profiles. A breaking removal requires a major release.

For example, the Asana projection review would route to the Rooms maintainer,
track OAuth and upstream API drift, and look for demand plus a repeatable
recovery test. Hours, named coverage and disposition are pending. This sample
makes no change to the adapter's status.
