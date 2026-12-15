# AgentPlat project governance

**Draft for owner review.** The roles, cadence, and appeal process below are
proposals. Current review and release authority is documented in
[CODEOWNERS](.github/CODEOWNERS), [the release guide](RELEASING.md), and the
[release security boundary](docs/security/npm-release-security.md).

## Proposed roles and coverage

The project owner is currently the sole maintainer. The role map describes
responsibilities and proposed coverage; staffed assignments are recorded below.

| Role | Mandate |
| --- | --- |
| Project owner | Confirm scope, appoint or replace role holders, decide cross-area policy, and record unresolved technical appeals. |
| Area maintainer | Triage changes, review evidence and compatibility, record decisions within the assigned area, and prepare a successor. |
| Secondary maintainer | Shadow reviews and keep the handoff current. Exercise the review or triage authority already granted to them. |
| Community steward | Guide contributors, route issues and appeals, and prepare the quarterly report. |
| Contributor | Propose changes, reproduce issues, and contribute independent review or operating evidence. |

| Area | Primary role | Secondary role | Routing references |
| --- | --- | --- | --- |
| Runtime, sessions, tools, memory | Runtime maintainer (pending owner confirmation) | Rooms maintainer | [Architecture](docs/architecture.md) |
| Agent Rooms, planner, delivery adapters | Rooms maintainer (project owner, interim) | Pending owner confirmation | [Rooms](docs/agent-rooms.md) |
| Collective Runtime, Agent Mesh, trust, inference | Collective maintainer | Runtime maintainer | [Architecture](docs/architecture.md) |
| Distribution, CI and supply chain | Release maintainer | Project owner | [CODEOWNERS](.github/CODEOWNERS), [release guide](RELEASING.md) |
| Contribution intake and initial issue triage | Project owner (interim) | Pending owner confirmation | [Contribution guide](CONTRIBUTING.md) |
| Guides, examples and extension intake | Community steward | Affected area maintainer | [Contribution guide](CONTRIBUTING.md) |
| Experimental and research materials | Research maintainer | Affected area maintainer | [Evidence Boundary](docs/research/README.md) |

The project owner is the interim primary for Agent Rooms, AgentPlat Planner,
and delivery adapters. The secondary assignment for that area remains open
until the owner confirms a person. The project owner also handles contribution
intake and initial issue triage on an interim basis. Other appointments are
pending. The owner records a primary and secondary for each area before
activating the roster. Start from the
[module inventory](docs/community/roadmap.md#module-portfolio) when routing a
package-level question.

## Decisions and appeals

1. Open a change proposal with a baseline, minimal scenario, alternatives and
   compatibility implications. The area maintainer records the scope and
   evidence needed. Anyone can comment on public technical proposals.
2. For localized changes, use the issue or pull request as the decision
   record. For cross-package architecture or changes to public guarantees,
   write an ADR under [docs/adr](docs/adr/) and link the proposal, alternatives,
   tests, affected surfaces and transition plan.
3. Record the date, decision-maker, outcome (accept, defer or decline), reasons,
   unresolved objections and any review trigger. For a deferral include the
   next decision date and dependency. Follow existing repository review
   requirements for any implementation.
4. Request reconsideration in the decision thread with new evidence, a missed
   compatibility issue or a procedural concern. A steward routes the appeal
   to an unconflicted maintainer. The owner resolves unresolved or cross-area
   appeals if unconflicted. When the owner made the original decision, the
   appeal reviewer remains pending until the owner confirms an independent
   person. Record the appeal and keep it open pending that confirmation.
   If no authorized unconflicted reviewer is available, defer the affected
   decision and record the dependency. Keep conduct reports within the
   proposed confidential process.

**Synthetic API decision walkthrough.** An external contributor proposes a
new required field on a published event after a consumer misroutes an event.
The area maintainer asks for a fixture produced by an older package and a
consumer compiled against the current export. A reviewer reproduces the
compatibility break. The ADR records a decline of the required field and
acceptance of an optional field with a documented default, pending tests of
old event replay and current type consumers. The contributor can request
reconsideration with a replay case where the default is ambiguous. This
walkthrough is a tabletop example. A real proposal with an external
contributor is pending.

## Continuity tabletop

If the Rooms primary is unavailable before a secondary is confirmed, record
the coverage gap and defer decisions that require the absent maintainer.

Before confirming secondary coverage, have the secondary shadow one issue
triage and one review. Maintain a handoff with paths, pending decisions, test
commands and dates. Keep credentials and private reports in their authorized
systems.

| Simulated event | Expected handling |
| --- | --- |
| Primary is unavailable with a docs issue and API PR in flight | Secondary reproduces the issue, logs status and runs the affected checks. When an authorized review is unavailable, record the blocker and defer merge. |
| A release is ready during the same absence | Secondary records the commit, artifact and gate status. A blocked approval stays blocked until an authorized reviewer is available. |
| Primary returns or a successor is appointed | Reconcile pending reviews, record the handback and revise the coverage map. Any authority changes follow the existing project process. |

The tabletop covers triage, handback and the absence of an authorized approver.
A staffed rehearsal and permanent succession nominees are pending owner review.

## Review exceptions

The documented standing owner exception is account-scoped. Required checks
still apply. For the legacy staged release path, the release exception retains
exact staged-byte review and npm 2FA. The separate release-level OIDC profile
uses its documented deployment approval, exact artifact checks and registry
verification. See the [standing exception and history](docs/security/npm-release-security.md#standing-owner-release-exception--2026-09-21)
and the [release-level controls](docs/security/npm-direct-release.md#execution-and-checks).

**Quarterly review.** The project owner reviews the use of PR and npm release
exceptions each quarter and records the outcome. Sample each documented
exception used in the period. Record the applicable policy, decision date,
exact commit and run, evidence of eligible actor and required checks,
profile-specific artifact and approval checks, and disposition. Identify any
review of the owner's own activity as a self-review. Check for authority drift,
missing proof, and whether the rationale still applies. Record corrective
action and a next review date. Keep credentials and access-specific evidence
references private.

**Synthetic trace.** Owner PR exception, commit `<source-sha>`, check
`<check-run>` passed, authorized actor and applicable ruleset confirmed,
disposition retain until the next scheduled review. Report missing evidence
explicitly. This sample does not attest to any live configuration or actual
exception use.
