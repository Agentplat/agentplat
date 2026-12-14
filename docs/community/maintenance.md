# Project maintenance and sustainability

**Evidence sheet v1 · snapshot dated 2026-12-12.** Release claims refer to the
[verified 1.11.0 distribution](https://doc.agentplat.com/releases/1.11.0).
Reporting, staffing, funding, and procurement procedures on this page are
drafts for owner review.

## Evidence sheet

| Practice | Reference | Scope and evidence to refresh |
| --- | --- | --- |
| License and marks | [Apache-2.0](../../LICENSE), [brand guidelines](../../TRADEMARKS.md) | Code licensing and brand guidance have separate sources. |
| Compatibility and release | [Stability](../stability.md), [release guide](../../RELEASING.md), [release security](../security/npm-release-security.md) | Versioned contracts and documented controls. Check the specific release and applicable approval profile. |
| Repository review and testing | [CODEOWNERS](../../.github/CODEOWNERS), [CI workflows](../../.github/workflows/), [governance draft](../../GOVERNANCE.md#review-exceptions) | Rules exist in source. For observed enforcement, link required checks, protected settings evidence, and any profile-specific exception record for the audited revision. |
| Vulnerability and dependency handling | [Security Policy](../../SECURITY.md), [Dependabot configuration](../../.github/dependabot.yml), [triage](#dependency-triage) | Reporting and update paths are documented. Confirm current routing and queue age per period. |
| Release evidence and operational limits | [Maturity matrix](../component-maturity.md), [Evidence Boundary](../research/README.md) | Record exact package, configuration and test coverage before drawing operational conclusions. |

Use [OpenSSF Scorecard](https://openssf.org/projects/scorecard/) as an auxiliary
checklist for branch protection, review, dependency updates and release
practices. If a scan is available, record the tool version, date, scanned
revision and individual findings with links. Explain discrepancies such as
documented owner exceptions against exact gate evidence. This sheet records
references and an observed PR queue. It includes no observed Scorecard scan
or assurance rating.

## Funding, support and portability

The repository's code is available under [Apache-2.0](../../LICENSE).
Adopters can run the framework and supported adapters on infrastructure they
control. They supply hosting, model access, identity, operational policy and
ongoing operations. The [production guide](../production.md) describes the
operational controls and the [stability policy](../stability.md#maintenance-and-support)
states the maintenance and support scope. The [project contact page](https://agentplat.com/#contact)
is an inquiry route. Commercial service availability, funding sources, partner
commitments, prices and SLAs require owner confirmation before they appear in
an offer or report.

For a proposed funding model, the owner should state how maintenance is funded,
which activities that funding covers, how paid work affects prioritization,
what services are available, and how conflicts are disclosed. Review quarterly
with release, security, mentoring and adapter-maintenance capacity in view.

**Procurement exit exercise.** Describe a deployment using published packages,
adopter-managed storage, and a replaceable runtime/provider. Inventory the
coordinated version and lockfile, Room state, artifacts, events, audit and
approval history, tenant and identity mappings, and external payload stores.
For each, name the operator, documented backup/restore method and migration
requirements. In a disposable environment, restore under the adopter's
credentials, check that a known Room and its decision history survive, and
replay a deterministic request with external effects disabled. Separately
describe revocation of old credentials, connector cutover, and deletion or
retention obligations. Use the
[portable execution guide](../portable-execution.md) and the
[production guide](../production.md) to identify adapter-specific steps.
Record the result, data that cannot move directly and any dependency on the
project operator. Procurement review and an independent restore rehearsal are
pending.

## Dependency triage

Review the [open Dependabot PRs](https://github.com/Agentplat/agentplat/pulls?q=is%3Apr+is%3Aopen+author%3Aapp%2Fdependabot)
weekly. The configured groups already distinguish root npm production and
development changes, GitHub Actions and separate example workspaces. For each
PR, record workspace and lockfile, runtime or build exposure, applicable
advisories, major-version or peer dependency changes, focused tests and action.
Compare overlapping updates such as the
[root Hono change](https://github.com/Agentplat/agentplat/pull/262) and the
[Rooms example Hono change](https://github.com/Agentplat/agentplat/pull/276)
against their distinct lockfiles before deciding they are duplicates. Group
changes in the same workspace when their compatibility and test scopes align.
Track related versions across workspaces without losing independent checks.

Prioritize exposed supported workloads with confirmed impact and release
workflow changes, then broken builds and supported compatibility changes.
Capture a follow-up with a reason and next date when coverage is missing.
At each review, close out superseded work through the existing review process
or record its successor. Recheck anything older than 30 days and document
age, dependency and disposition. Required tests and reviews still apply.

GitHub returned 12 open Dependabot PRs for the snapshot, with an age cutoff
of 2026-12-13 at 01:30 UTC. Median age was 27.5 days and maximum 66 days,
using completed UTC days since creation, including all returned open PRs and
ignoring update dates. The oldest was the
[Vitest update](https://github.com/Agentplat/agentplat/pull/214). These are
queue-age measurements. Individual exposure and compatibility decisions
remain pending.

## Quarterly report

Use a UTC quarter, an as-of time, source links, and a named report reviewer.
Record denominators and exclusions. Classify evidence at collection as
independent user/contributor, partner, founding team, automation, or unknown.
Publish cohorts separately. Count unique people or projects once per
applicable metric. Keep identifiers private unless opted in. Distinguish an
observed zero from uncollected data.

| Indicator | Counting method | Quarter result |
| --- | --- | --- |
| Independent projects and operated cases | Count distinct opt-in external projects. Count operated cases separately when the operator confirms an actual use, version, time window and evidence scope. A demo, download or star alone does not qualify. | Uncollected |
| Recurring external contributors | Count independent people with a merged substantive PR this quarter and at least one earlier accepted change. Report partners and founders separately. | Uncollected |
| First human response | For public issues and PRs opened in the quarter, report median elapsed hours to a substantive maintainer response. Exclude bot replies and show the share unanswered at cutoff and the eligible denominator. | Uncollected |
| Starter-task conversion | Report accepted first-task PRs and unique independent submitters, keyed by task ID. Denominator is independent submitters of linked starter-task PRs from the quarter. Report acceptance as of the cutoff and open submissions separately. | Uncollected |
| Second contribution | Among independent first-time contributors with a merged PR and a full subsequent 90-day window, report how many had a second merged PR within 90 days. | Uncollected |
| Independent tutorial continuity | Check whether each opt-in external tutorial from the prior report still reproduces one published release later. Record tested versions, successful, failed, untested, and the eligible number. | Uncollected |
| Maintenance capacity | Record staffed primary/secondary coverage, dependency age median/max, verified release receipts and pending exception reviews, with dates and denominators. | Queue snapshot above. Other items uncollected. |

Publish only with owner review and consent for named evidence. Include the
[case template](../discoverability/customer-case-template.md) for opt-in
submissions. Report discovery experiments separately because assistant
mentions are neither operated cases nor external contributions.

## Discovery and independent write-ups

Run the existing [discoverability protocol](../discoverability/measurement.md)
in fresh, context-free assistant sessions. Keep search-on and search-off
batches distinct. Retain errors, commission manual review of inaccurate
recommendations and poor-fit controls, and record proposed corrections and a
rerun date. The local scorer is available. Independent observations for this
review are pending.

Reserve space in the report for co-authored reproducible tutorials and
critical accounts from independent maintainers. A contributor can use the
[change proposal form](https://github.com/Agentplat/agentplat/issues/new/choose)
with a synthetic reproduction, dependency versions, expected result, known
failures and a proposed check at the next release. Confirm reviewer,
attribution, author consent and criteria before publication. An independent
author can document where another library is a better fit. Proposed outreach
and the first publication require owner approval and volunteer participation.
