import { ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';

const stages = new Set(['workflow', 'request', 'plan', 'tool', 'approval', 'outcome']);

function requestStage(request) {
  const path = new URL(request.url).pathname;
  if (/^\/rooms\/[^/]+\/plans(?:\/|$)/u.test(path)) return 'plan';
  if (/^\/(?:rooms\/[^/]+\/)?approvals(?:\/|$)/u.test(path)) return 'approval';
  if (/^\/rooms\/[^/]+\/(?:artifacts|live)(?:\/|$)/u.test(path)) return 'outcome';
  return 'request';
}

function incomingContext(request) {
  const header = request.headers.get('traceparent') ?? '';
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/u.exec(header);
  if (!match) return ROOT_CONTEXT;
  const [, traceId, spanId, flags] = match;
  const parent = { traceId, spanId, traceFlags: Number.parseInt(flags, 16) & 1, isRemote: true };
  return trace.isSpanContextValid(parent)
    ? trace.setSpanContext(ROOT_CONTEXT, parent)
    : ROOT_CONTEXT;
}

export function traceHeader(span) {
  const { traceId, spanId, traceFlags } = span.spanContext();
  return `00-${traceId}-${spanId}-0${traceFlags & 1}`;
}

export function createTelemetry(serviceName, {
  traceExporter = new OTLPTraceExporter({ timeoutMillis: 1_500 }),
  metricExporter = new OTLPMetricExporter({ timeoutMillis: 1_500 }),
} = {}) {
  const resource = resourceFromAttributes({ 'service.name': serviceName });
  const traces = new TracerProvider({
    resource,
    spanProcessors: [new BatchSpanProcessor({ exporter: traceExporter, exportTimeoutMillis: 2_000 })],
  });
  const metrics = new MeterProvider({
    resource,
    readers: [new PeriodicExportingMetricReader({
      exporter: metricExporter,
      exportIntervalMillis: 5_000,
      exportTimeoutMillis: 2_000,
      cardinalityLimits: { default: 32 },
    })],
  });
  const tracer = traces.getTracer('agentplat-rooms');
  const meter = metrics.getMeter('agentplat-rooms');
  const operations = meter.createCounter('rooms_operations');
  const duration = meter.createHistogram('rooms_operation_duration_seconds', {
    advice: { explicitBucketBoundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10] },
  });
  const queueAge = meter.createObservableGauge('rooms_ready_inbox_age_seconds');
  const heartbeat = meter.createObservableGauge('rooms_worker_last_poll_timestamp_seconds');
  let queueSample;
  queueAge.addCallback((observer) => {
    if (queueSample) observer.observe(queueSample.age);
  });
  heartbeat.addCallback((observer) => {
    if (queueSample) observer.observe(queueSample.timestamp);
  });

  async function measure(stage, fn, {
    parent = ROOT_CONTEXT,
    kind = SpanKind.INTERNAL,
    outcome = () => 'success',
  } = {}) {
    if (!stages.has(stage)) throw new TypeError('Unknown Rooms telemetry stage');
    const span = tracer.startSpan(`rooms.${stage}`, { kind }, parent);
    const started = performance.now();
    let result = 'error';
    try {
      const value = await fn(span);
      result = outcome(value);
      return value;
    } finally {
      span.setStatus({ code: result === 'success' ? SpanStatusCode.OK : SpanStatusCode.ERROR });
      span.setAttribute('rooms.outcome', result);
      operations.add(1, { stage, outcome: result });
      duration.record((performance.now() - started) / 1_000, { stage });
      span.end();
    }
  }

  return {
    measure,
    request(request, dispatch) {
      const path = new URL(request.url).pathname;
      if (path === '/health') return dispatch(request);
      return measure(requestStage(request), () => dispatch(request), {
        parent: incomingContext(request),
        kind: SpanKind.SERVER,
        outcome: (response) => response.status >= 500 ? 'error'
          : response.status >= 400 ? 'rejected' : 'success',
      });
    },
    queue(states) {
      const now = Date.now();
      queueSample = {
        timestamp: now / 1_000,
        age: Math.max(0, ...states.map((state) => (now - Date.parse(state.updatedAt)) / 1_000)),
      };
    },
    async shutdown() {
      const exportResults = await Promise.allSettled([traces.shutdown(), metrics.shutdown()]);
      if (exportResults.some(({ status }) => status === 'rejected')) {
        console.warn('Rooms telemetry shutdown failed to flush all signals.');
      }
    },
  };
}
