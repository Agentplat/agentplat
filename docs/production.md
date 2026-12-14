# Production deployment

AgentPlat's maintainer reports that AgentPlat packages are already used in
production. This is a maintainer-reported deployment statement, not a published
customer study: package versions, workload, observation period and incident
metrics have not yet been recorded here. It does not expand the paper's evidence.

See [release channels](release-channels.md) for the current stable npm cohort.
The published consumer checks demonstrate bounded integration for the
configurations exercised in the release record.

## Supported application boundaries

Use the exported APIs under the [stability contract](stability.md). Start from
[persistent collaboration](getting-started/persistent-collaboration.md) and
[integration controls](getting-started/integration-controls.md). Reference demos
supply development defaults; applications must configure their actual host.

Use the [enterprise operations dossier](security/enterprise-operations.md) to
assign control owners and review recovery, data handling, audit and pause
procedures for the selected deployment.

| Deployment concern | Application configuration and acceptance check |
| --- | --- |
| Runtime and installation | Use a Node version supported by every selected package and adapter; the release includes a Node 22 consumer check. Pin coordinated package versions and commit the lockfile. |
| Persistence | Choose durable PostgreSQL/Redis/Temporal adapters as applicable. Apply documented migrations, back up data and exercise restore before accepting production traffic. In-memory stores provide no restart durability. |
| Identity and authorization | Verify principals and tenant boundaries at ingress. Connect policy and approval checkpoints to the actual execution path; direct provider or handler calls do not inherit opt-in controls. |
| External effects | Supply idempotency keys, bounded retries and reconciliation for uncertain outcomes. Verify that restart after an effect does not duplicate the action. |
| Distributed work | Configure lease expiry, fencing and drain behavior in the owning adapters. Test interruption and recovery with the selected database and worker topology. |
| Operations | Collect structured errors and audit events, monitor backlog and failed/reconciling work, and define alerts, retention and operator recovery procedures. |
| Secrets and network | Supply credentials outside source, restrict database/tool access, and configure authenticated transport and peer key custody for Mesh. |
| Capacity | Measure latency, throughput and recovery on the intended workload. Local deterministic tests do not define a production capacity limit. |

For the Rooms API example, see the [operations runbook](../examples/rooms-api/observability/README.md)
for readiness checks, a synthetic OpenTelemetry workflow, starter objectives
and alert drills.

## Adopting the current release

Pin the AgentPlat packages your application uses to the same exact stable
version and retain its lockfile. Review the [Planner migration guide](releases/room-planner-1.4.0-adoption.md)
and [persistent-memory consumer guide](getting-started/persistent-memory-consumer.md)
when enabling those optional profiles. Package installation does not apply schema
migrations or enable optional capabilities. Rehearse migration, backup/restore and
recovery on the application's own non-production environment before a separately
authorized production rollout.

## Migration from previews

The [first stable release](releases/stable1-distribution-20260922.md) carried
the beta.9 runtime improvements and introduced the 1.x stability policy.
Beta.9 was partially published and the beta.10 candidate was unpublished.

When upgrading from a preview, review the release and migration notes through
the stable version you select. Upgrade all AgentPlat packages together and
regenerate the lockfile. Compile the application, run its integration tests and
verify its adapters in staging.
Exercise restart, approval, failed external-effect and recovery paths before
rolling out. Preserve the old lockfile and deployment artifact for rollback;
restore data only under the adapter's documented migration/restore procedure.

Deployment acceptance depends on the application's configuration and workload.
The [component matrix](component-maturity.md) records the available evidence.
