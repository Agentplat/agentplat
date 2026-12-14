import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AgentRoomOperationalEventProjector,
  AgentRoomPlannerBridge,
  agentRoomProjectionId,
  InMemoryAgentRoomCoordinationStore,
  InMemoryAgentRoomPlanStore,
  InMemoryAgentRoomProjectionCheckpointStore,
} from '@agentplat/rooms';

test('accepted Handoff operational event is projected idempotently into coordination', async () => {
  const events = [
    {
      sequence: 1,
      source: 'room_handoffs',
      sourceId: 'handoff-1',
      eventType: 'accepted',
    },
  ];
  const coordination = new InMemoryAgentRoomCoordinationStore();
  const projector = new AgentRoomOperationalEventProjector(
    {
      listAfter: async ({ afterSequence }) =>
        events.filter((event) => event.sequence > afterSequence),
    },
    new InMemoryAgentRoomProjectionCheckpointStore(),
    coordination,
    { get: async () => ({ handoffId: 'handoff-1', status: 'accepted' }) }
  );
  const first = await projector.project({
    tenantId: 'tenant-1',
    roomId: 'room-1',
  });
  assert.equal(first.projected, 1);
  const state = await coordination.load('tenant-1', 'room-1', 'room:room-1');
  assert.deepEqual(state.items[0], {
    itemId: 'handoff:handoff-1',
    kind: 'handoff',
    referenceId: 'handoff-1',
    status: 'pending',
    operationId: 'room:room-1:handoff:handoff:handoff-1',
    attempts: 0,
    runIds: [],
  });
  const replay = await projector.project({
    tenantId: 'tenant-1',
    roomId: 'room-1',
  });
  assert.equal(replay.projected, 0);
});

test('coordination checkpoint rebuilds from the stream with independent scoped progress', async () => {
  const checkpoints = new InMemoryAgentRoomProjectionCheckpointStore();
  await checkpoints.compareAndSet({
    projectionId: 'agent-room-coordination:scope:east:雪',
    expectedSequence: 0,
    nextSequence: 30,
  });
  const projector = new AgentRoomOperationalEventProjector(
    { listAfter: async ({ afterSequence }) =>
      afterSequence ? [] : [{ sequence: 1, source: 'room_plans' }],
    },
    checkpoints, {}, {},
  );
  for (const scope of [
    { tenantId: 'scope:east', roomId: '雪' },
    { tenantId: 'scope', roomId: 'east:雪' },
    { tenantId: 'scope', roomId: '雪' },
  ]) {
    assert.deepEqual(await projector.project(scope), { projected: 1, sequence: 1 });
    assert.equal(await checkpoints.load(agentRoomProjectionId('agent-room-coordination', scope)), 1);
  }
});

for (const planCount of [1, 5, 50]) {
  test(`messages do no Planner work with ${planCount} plans; approval progress survives retry`, async () => {
    const scope = { tenantId: 'tenant', roomId: 'room' };
    const at = '2026-01-01T00:00:00.000Z';
    const store = new InMemoryAgentRoomPlanStore();
    const agentStep = {
      stepId: 'draft', kind: 'agent_task', participantId: 'worker',
      instruction: 'Draft a brief', expectedOutput: 'Brief', expectedArtifactKind: 'brief',
    };
    for (let index = 0; index < planCount; index++) {
      const governed = index === 0;
      await store.compareAndSet({
        expectedRevision: null,
        state: {
          ...scope, planId: `plan-${index}`, planVersion: 1,
          objective: 'Draft a brief', revision: 0,
          status: governed ? 'waiting_for_human' : 'active',
          steps: governed ? [
            { stepId: 'review', kind: 'approval', targetType: 'room', targetId: 'room' },
            { ...agentStep, dependencies: ['review'] },
          ] : [agentStep],
          materialized: governed ? { review: 'approval' } : { draft: `unrelated-${index}` },
          stepStatuses: governed ? { draft: 'pending', review: 'waiting_for_human' } : { draft: 'active' },
          createdAt: at, updatedAt: at,
        },
      });
    }
    let roomReads = 0, planReads = 0, writes = 0, failMaterialization = true;
    const tasks = [];
    const rooms = {
      async getRoomState() {
        roomReads++;
        return { tasks, approvals: [{ id: 'approval', status: 'approved' }] };
      },
      async createTask(_tenantId, _roomId, input) {
        const task = { id: input.id, status: 'pending' };
        tasks.push(task);
        return task;
      },
    };
    const bridge = new AgentRoomPlannerBridge({
      load: store.load.bind(store),
      list() { assert.fail('unfiltered plan list'); },
      async listAffected(...input) {
        planReads++;
        return store.listAffected(...input);
      },
      async compareAndSet(input) {
        if (failMaterialization && input.state.status === 'materializing') {
          failMaterialization = false;
          throw new Error('interrupted before task materialization');
        }
        writes++;
        return store.compareAndSet(input);
      },
    }, rooms, {}, {});
    const row = (sequence, eventType, payload = {}) => ({
      ...scope, sequence, eventType, payload, source: 'events', sourceId: `event-${sequence}`, occurredAt: at,
    });
    const rows = Array.from({ length: 100 }, (_, index) => row(index + 1, 'message_created'));
    const projector = new AgentRoomOperationalEventProjector(
      { listAfter: async ({ afterSequence, limit }) =>
        rows.filter((event) => event.sequence > afterSequence).slice(0, limit),
      },
      new InMemoryAgentRoomProjectionCheckpointStore(), {}, {}, bridge,
    );
    assert.equal((await projector.project(scope)).projected, 100);
    assert.deepEqual({ roomReads, planReads, writes }, { roomReads: 0, planReads: 0, writes: 0 });

    rows.push(row(101, 'task_run_completed', { taskId: 'unknown-task' }));
    assert.equal((await projector.project(scope)).projected, 1);
    assert.deepEqual({ roomReads, planReads, writes }, { roomReads: 0, planReads: 1, writes: 0 });

    rows.push(row(102, 'approval_granted', { approvalId: 'approval' }));
    await assert.rejects(projector.project(scope), /interrupted before task materialization/);
    assert.deepEqual({ writes, tasks: tasks.length }, { writes: 1, tasks: 0 });
    assert.equal((await projector.project(scope)).projected, 1);
    assert.equal(tasks.length, 1);
    const taskId = tasks[0].id;
    rows.push(row(103, 'task_created', { taskId }));
    await projector.project(scope);
    const stableWrites = writes;
    rows.push(row(104, 'approval_granted', { approvalId: 'approval' }));
    rows.push(row(105, 'task_run_started', { taskId }));
    await projector.project(scope);
    assert.equal(writes, stableWrites);
    assert.equal(tasks.length, 1);
    const current = await store.load(scope.tenantId, scope.roomId, 'plan-0');
    assert.deepEqual(current.stepStatuses, { draft: 'active', review: 'completed' });
  });
}
