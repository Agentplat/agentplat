import assert from 'node:assert/strict';
import test from 'node:test';

import {
  InMemoryHumanContributionDeliveryStore,
  WorkManagementDeliveryRuntime,
} from '@agentplat/rooms';

function simulateProjection(providerId) {
  const projections = new Map();
  return {
    providerId,
    projections,
    async lookupContributionTask({ idempotencyKey }) {
      return projections.get(idempotencyKey) ?? null;
    },
    async createContributionTask({ idempotencyKey, contribution }) {
      assert.equal(projections.has(idempotencyKey), false);
      projections.set(idempotencyKey, {
        externalId: `${providerId}:${contribution.contributionId}`,
        revision: contribution.revision,
      });
      throw new Error('Simulated lost acknowledgement after external create');
    },
    async updateContributionTask({ externalId, idempotencyKey, contribution }) {
      const existing = projections.get(idempotencyKey);
      assert.equal(existing.externalId, externalId);
      projections.set(idempotencyKey, { externalId, revision: contribution.revision });
    },
  };
}

test('notification and review-task projections recover independently via the Rooms contract', async () => {
  const providers = [
    simulateProjection('notification'),
    simulateProjection('review-task'),
  ];
  const store = new InMemoryHumanContributionDeliveryStore();
  let time = Date.parse('2026-10-01T00:00:00Z');
  const startRuntime = () => new WorkManagementDeliveryRuntime(store, providers, {
    clock: () => new Date(time),
    baseRetryMs: 10,
  });

  const contribution = Object.freeze({
    tenantId: 'tenant-1',
    roomId: 'room-1',
    contributionId: 'contribution-1',
    requestedByParticipantId: 'agent-1',
    instruction: 'Review the synthetic proposal.',
    expectedOutput: 'A review note.',
    dependencies: [],
    blocking: true,
    status: 'requested',
    revision: 0,
    artifactIds: [],
    events: [],
    createdAt: new Date(time).toISOString(),
    updatedAt: new Date(time).toISOString(),
  });

  const initialRuntime = startRuntime();
  const failedDeliveries = new Map();
  for (const { providerId } of providers) {
    const queued = await initialRuntime.enqueue({ contribution, providerId });
    const failed = await initialRuntime.synchronize({
      contribution,
      providerId,
      expectedRevision: queued.revision,
      leaseToken: `initial:${providerId}`,
    });
    assert.equal(failed.status, 'failed');
    assert.match(failed.lastError, /lost acknowledgement/);
    failedDeliveries.set(providerId, failed);
  }

  time += 11;
  const restartedRuntime = startRuntime();
  const updatedContribution = Object.freeze({
    ...contribution,
    assignedParticipantId: 'reviewer-1',
    status: 'assigned',
    revision: 1,
    updatedAt: new Date(time).toISOString(),
  });
  const projectionKeys = new Set();
  for (const { providerId, projections } of providers) {
    const recovered = await restartedRuntime.synchronize({
      contribution,
      providerId,
      expectedRevision: failedDeliveries.get(providerId).revision,
      leaseToken: `recovery:${providerId}`,
    });
    assert.equal(recovered.status, 'synchronized');
    assert.equal(recovered.externalId, `${providerId}:contribution-1`);
    assert.equal(recovered.synchronizedContributionRevision, 0);
    projectionKeys.add(recovered.providerReceipt.idempotencyKey);

    const queuedUpdate = await restartedRuntime.enqueue({
      contribution: updatedContribution,
      providerId,
    });
    const updated = await restartedRuntime.synchronize({
      contribution: updatedContribution,
      providerId,
      expectedRevision: queuedUpdate.revision,
      leaseToken: `update:${providerId}`,
    });
    assert.equal(updated.status, 'synchronized');
    assert.equal(updated.externalId, recovered.externalId);
    assert.equal(updated.synchronizedContributionRevision, 1);
    assert.equal(projections.size, 1);
    assert.deepEqual(projections.get(recovered.providerReceipt.idempotencyKey), {
      externalId: recovered.externalId,
      revision: 1,
    });
  }
  assert.equal(projectionKeys.size, providers.length);
});
