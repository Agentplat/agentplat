import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AggregationTemporality } from '@opentelemetry/sdk-metrics';
import { createTelemetry, traceHeader } from '../src/telemetry.mjs';

test('exports bounded stage metrics and links the request to its workflow', async () => {
  const spans = [];
  const metrics = [];
  const telemetry = createTelemetry('rooms-test', {
    traceExporter: {
      export(batch, done) {
        spans.push(...batch);
        done({ code: 0 });
      },
      shutdown: async () => {},
    },
    metricExporter: {
      selectAggregationTemporality: () => AggregationTemporality.CUMULATIVE,
      export(batch, done) {
        metrics.push(...batch.scopeMetrics.flatMap((scope) => scope.metrics));
        done({ code: 0 });
      },
      forceFlush: async () => {},
      shutdown: async () => {},
    },
  });
  try {
    await telemetry.measure('workflow', async (workflow) => {
      const request = new Request('http://localhost/rooms/synthetic-room/plans?value=synthetic-query', {
        method: 'POST',
        body: 'synthetic-body',
        headers: { 'X-Agentplat-Tenant-Id': 'synthetic-tenant', traceparent: traceHeader(workflow) },
      });
      const response = await telemetry.request(request, () => new Response(null, { status: 403 }));
      assert.equal(response.status, 403);
    });
    telemetry.queue([]);
  } finally {
    await telemetry.shutdown();
  }

  const workflow = spans.find((span) => span.name === 'rooms.workflow');
  const plan = spans.find((span) => span.name === 'rooms.plan');
  assert.equal(plan.spanContext().traceId, workflow.spanContext().traceId);
  assert.equal(plan.parentSpanContext.spanId, workflow.spanContext().spanId);
  assert.deepEqual(plan.attributes, { 'rooms.outcome': 'rejected' });
  const operations = metrics.find(({ descriptor }) => descriptor.name === 'rooms_operations');
  assert.deepEqual(operations.dataPoints.map(({ attributes }) => attributes), [
    { stage: 'plan', outcome: 'rejected' },
    { stage: 'workflow', outcome: 'success' },
  ]);
  assert.doesNotMatch(JSON.stringify(operations), /synthetic-/u);
});
