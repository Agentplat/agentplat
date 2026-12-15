# Rooms API operations

## Telemetry

Run the [local Node.js example](../README.md#run-directly-on-nodejs) with
`ROOMS_OTEL=1` and `OTEL_EXPORTER_OTLP_ENDPOINT` set to a private OTLP/HTTP
collector that accepts JSON. Route traces to Tempo and cumulative metrics to
Prometheus. Preserve the Prometheus `job` label from `service.name`. The API
exports under `agentplat-rooms-api` and the synthetic client under
`agentplat-rooms-telemetry-demo`. When adapting the example for replicas, assign
a distinct `service.instance.id` at collection and scope the alert for a missing
series to the expected targets.
[Prometheus OTLP ingestion guide](https://prometheus.io/docs/guides/opentelemetry/).

Run from `examples/rooms-api` with the same collector endpoint:

```sh
node scripts/telemetry-demo.mjs
```

The client creates a Room and plan, invokes one deterministic local tool,
records an artifact, approves it and checks the final Room state. It prints
the trace ID. Import [dashboard.json](dashboard.json) into Grafana, select
Prometheus and Tempo, and paste the trace ID in the dashboard field. The
workflow, HTTP request, plan, tool, approval and outcome spans share one trace
across the client and API. The dashboard shows operation rates and latency
by stage, the worker heartbeat and the oldest discovered ready inbox.
[Grafana traces visualization](https://grafana.com/docs/grafana/latest/visualizations/panels-visualizations/visualizations/traces/).

Signals use fixed stage and outcome values. Payloads, tenant and Room IDs,
tool arguments, approval comments, request paths and exception text stay out
of telemetry. The HTTP span measures time to response headers for streaming
routes. The inbox age uses the latest persisted revision timestamp of each
ready inbox in the discovered batch. An empty scan reports zero. Use
per-item enqueue timestamps from the application when measuring the true
age of individual queued items.

## Starter objectives

| Signal | Initial objective | Measurement |
| --- | --- | --- |
| Latency | p95 below 250 ms over 30 minutes | HTTP operation histogram for interactive routes. Establish separate budgets for model execution and stream delivery. |
| Success | At least 99.5% over seven days | Successful responses divided by all successful and server-error responses. Track client rejections separately. Require an adequate sample before acting. |
| Queue age | Discover ready work within 60 seconds | Use enqueue timestamps for a per-item objective. A discovered inbox with no progress for 60 seconds is a first triage signal. |
| Recovery | Resume ready work within 90 seconds of a worker interruption | Run a synthetic leased assignment, interrupt the worker and time until one replacement completes the same operation. Record readiness and the durable outcome. |

Adjust the windows and thresholds for workload, lease duration and on-call
coverage. The targets are starting points for local drills.

## Ready inbox backlog

Check the heartbeat, PostgreSQL connectivity and recent migration state. Compare
the oldest ready inbox with worker throughput and retry timing. Inspect lease
expiry and retryable failures using authorized Room views. Verify that the
backlog shrinks after the worker recovers and that a known pending operation
reaches its intended outcome under the original operation ID.

## Worker telemetry gap

Compare `/health` and `/ready` with collector ingress and Prometheus ingestion.
If readiness also fails, assess PostgreSQL, migration state and worker logs.
If readiness succeeds, restore the export and ingestion path. Confirm that
the heartbeat timestamp advances and verify a fresh synthetic workflow in Tempo.

## Alert drill

Run `promtool test rules alerts.test.yml` from this directory. The synthetic
timeline covers the warning delay, a backlog firing at minute 5 and resolving
at minute 6, and stale or absent heartbeat alerts firing at minute 3 and
resolving at minute 4. Use [alerts.yml](alerts.yml) as a starter rule group.
When connecting an on-call receiver, repeat the drill through your own
notification route and record the firing and resolution timestamps there.
