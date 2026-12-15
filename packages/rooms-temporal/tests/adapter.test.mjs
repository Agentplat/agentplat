import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AgentRoomCoordinationRuntime,
  InMemoryAgentRoomCoordinationStore,
} from '@agentplat/rooms';
import {
  createTemporalAgentRoomActivities,
  TemporalAgentRoomCoordinationAdapter,
} from '../dist/index.js';

const coordination = {
  tenantId: 'tenant-1',
  roomId: 'room-1',
  coordinationId: 'coordination-1',
  expectedRevision: 4,
};

function captureNotifications(workflowId) {
  const calls = [];
  const adapter = new TemporalAgentRoomCoordinationAdapter({
    client: {
      workflow: {
        signalWithStart: async (_workflow, options) => calls.push(options),
      },
    },
    taskQueue: 'agent-rooms',
    workflowId,
  });
  return { adapter, calls };
}

test('Temporal adapter uses signal-with-start without owning Room state', async () => {
  const { adapter, calls } = captureNotifications();
  await adapter.notify(coordination);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].taskQueue, 'agent-rooms');
  assert.deepEqual(calls[0].args, [coordination]);
  assert.deepEqual(calls[0].signalArgs, [4]);
});

test('workflow IDs separate tenants and stay stable across revisions', async () => {
  const { adapter, calls } = captureNotifications();
  await adapter.notify(coordination);
  await adapter.notify({ ...coordination, tenantId: 'tenant-2' });
  await adapter.notify({ ...coordination, expectedRevision: 5 });

  assert.notEqual(calls[0].workflowId, calls[1].workflowId);
  assert.deepEqual(calls.map(({ workflowId }) => workflowId), [
    'agentplat-room:tenant-1:room-1:coordination-1',
    'agentplat-room:tenant-2:room-1:coordination-1',
    'agentplat-room:tenant-1:room-1:coordination-1',
  ]);
});

test('workflow IDs escape separators and percent signs in each component', async () => {
  const { adapter, calls } = captureNotifications();
  await adapter.notify({
    ...coordination,
    tenantId: 'tenant:group',
    roomId: 'room',
    coordinationId: 'coordination:%3A',
  });
  await adapter.notify({
    ...coordination,
    tenantId: 'tenant',
    roomId: 'group:room',
    coordinationId: 'coordination:%3A',
  });

  assert.deepEqual(calls.map(({ workflowId }) => workflowId), [
    'agentplat-room:tenant%3Agroup:room:coordination%3A%253A',
    'agentplat-room:tenant:group%3Aroom:coordination%3A%253A',
  ]);
});

test('custom workflow ID generator receives the coordination identity', async () => {
  const inputs = [];
  const { adapter, calls } = captureNotifications((input) => {
    const { tenantId, roomId, coordinationId } = input;
    inputs.push({ tenantId, roomId, coordinationId });
    return `custom/${tenantId}/${roomId}/${coordinationId}`;
  });
  await adapter.notify(coordination);

  assert.deepEqual(inputs, [
    {
      tenantId: 'tenant-1',
      roomId: 'room-1',
      coordinationId: 'coordination-1',
    },
  ]);
  assert.equal(calls[0].workflowId, 'custom/tenant-1/room-1/coordination-1');
});

test('Temporal activity executes the canonical coordination runtime', async () => {
  const store = new InMemoryAgentRoomCoordinationStore();
  const runtime = new AgentRoomCoordinationRuntime(
    store,
    {
      routeMessage: async () => ({
        kind: 'assigned',
        participantIds: ['agent-1'],
        basis: 'router',
      }),
    },
    { get: async () => ({ status: 'accepted' }) },
    {
      dispatchMessage: async () => ({ status: 'completed', runIds: ['run-1'] }),
      dispatchHandoff: async () => ({ status: 'completed' }),
    }
  );
  await runtime.initialize({
    tenantId: 'tenant-1',
    roomId: 'room-1',
    coordinationId: 'coordination-1',
  });
  await runtime.enqueue({
    tenantId: 'tenant-1',
    roomId: 'room-1',
    coordinationId: 'coordination-1',
    expectedRevision: 0,
    itemId: 'message-1',
    kind: 'message',
    referenceId: 'message-1',
  });

  const activities = createTemporalAgentRoomActivities({ runtime, store });
  const result = await activities.runCoordinationCycle({
    tenantId: 'tenant-1',
    roomId: 'room-1',
    coordinationId: 'coordination-1',
    expectedRevision: 1,
    leaseToken: 'temporal-activity-1',
  });

  assert.equal(result.status, 'completed');
  assert.equal(result.hasPending, false);
  assert.equal(result.revision, 3);
});
