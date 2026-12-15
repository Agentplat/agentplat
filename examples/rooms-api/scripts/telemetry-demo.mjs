import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ROOT_CONTEXT, trace } from '@opentelemetry/api';
import { InMemoryToolRegistry } from '@agentplat/tools';
import { createTelemetry, traceHeader } from '../src/telemetry.mjs';

const base = process.env.API_URL ?? 'http://127.0.0.1:3000';
const tenant = `telemetry-demo-${randomUUID()}`;
const telemetry = createTelemetry('agentplat-rooms-telemetry-demo');
const tools = new InMemoryToolRegistry();
await tools.register({
  id: 'local-estimate',
  name: 'Local estimate',
  description: 'Compute a deterministic synthetic estimate',
  parameters: { type: 'object' },
}, {
  async invoke({ units }) {
    return { ok: true, value: { estimate: units * 2 } };
  },
});

try {
  await telemetry.measure('workflow', async (workflow) => {
    const parent = trace.setSpan(ROOT_CONTEXT, workflow);
    const headers = {
      'X-Agentplat-Tenant-Id': tenant,
      'Content-Type': 'application/json',
      traceparent: traceHeader(workflow),
    };
    async function request(path, body) {
      const response = await fetch(new URL(path, base), {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
      assert.ok(response.ok, `Synthetic Rooms request failed with HTTP ${response.status}`);
      return (await response.json()).data;
    }

    const room = await request('/rooms', {
      title: 'Synthetic estimate', goal: 'Review a synthetic estimate',
    });
    const path = `/rooms/${room.id}`;
    const reviewer = await request(`${path}/participants`, {
      type: 'human', displayName: 'Reviewer', role: 'owner', permissions: ['approve'],
    });
    const plan = await request(`${path}/plans`, {
      planId: 'estimate', objective: 'Review a synthetic estimate', steps: [],
    });
    assert.equal(plan.planId, 'estimate');
    const estimate = await telemetry.measure('tool', async () => {
      const { handler } = await tools.get('local-estimate');
      const result = await handler.invoke({ units: 3 }, {
        tenant: { tenantId: tenant }, toolId: 'local-estimate',
      });
      assert.ok(result.ok);
      return result.value;
    }, { parent });
    const artifact = await request(`${path}/artifacts`, {
      type: 'estimate', title: 'Synthetic estimate', content: estimate,
    });
    const approval = await request(`${path}/approvals`, {
      targetType: 'artifact', targetId: artifact.id, requestedBy: reviewer.id,
    });
    const decision = await request(`/approvals/${approval.id}/approve`, {
      decidedBy: reviewer.id,
    });
    assert.equal(decision.status, 'approved');
    const outcome = await telemetry.measure('outcome', () => request(path), { parent });
    assert.ok(outcome.approvals.some(({ status }) => status === 'approved'));
    console.log(`Synthetic operation completed. Trace ID: ${workflow.spanContext().traceId}`);
  });
} finally {
  await telemetry.shutdown();
}
