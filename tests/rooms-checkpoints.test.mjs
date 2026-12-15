import assert from 'node:assert/strict';
import test from 'node:test';

import {
  InterventionAwareRoomRunCheckpointHandler,
  InMemoryRoomRepository,
  RoomService,
} from '@agentplat/rooms';
import { DefaultAgentRuntime } from '@agentplat/runtime';

async function roomWithTask(runtime, actionLevel = 'external_write', options = {}) {
  const service = new RoomService({
    repository: new InMemoryRoomRepository(),
    runtime,
    requireProtectedActionCheckpoints: true,
    ...options,
  });
  const room = await service.createRoom('tenant-1', {
    title: 'Checkpoint Room',
    goal: 'Execute governed work',
  });
  const participant = await service.addParticipant('tenant-1', room.id, {
    type: 'agent',
    displayName: 'Worker',
    role: 'worker',
    permissions: ['task.run'],
    runtime: { platform: 'checkpoint-provider' },
  });
  const task = await service.createTask('tenant-1', room.id, {
    stepId: 'execute',
    assignedParticipantId: participant.id,
    instruction: 'Perform the operation.',
    expectedOutput: 'A result',
    expectedArtifactKind: 'result',
    actionLevel,
  });
  return { service, room, task };
}

test('RoomRun invokes hooks in order and renews the lease before dispatch', async () => {
  const runtime = new DefaultAgentRuntime();
  runtime.registerProvider('checkpoint-provider', {
    supportedCheckpoints: ['pre_action'],
    run: async (_agent, _input, context) => {
      await context.checkpoint({
        checkpoint: 'pre_action',
        payload: { action: 'external-write' },
      });
      return { status: 'completed', output: 'done' };
    },
  });
  let now = Date.parse('2026-07-14T12:00:00.000Z');
  const { service, room, task } = await roomWithTask(runtime, 'external_write', {
    clock: () => new Date(now),
    runTimeoutMs: 1000,
  });
  const phases = [];
  let initialLease;
  const run = await service.runTask('tenant-1', room.id, task.id, {
    onStarted: async ({ run }) => {
      initialLease = Date.parse(run.leaseExpiresAt);
      phases.push('onStarted');
    },
    onCheckpoint: async ({ checkpoint, run }) => {
      phases.push(checkpoint);
      if (checkpoint === 'pre_step') now += 1500;
      else assert.equal(Date.parse(run.leaseExpiresAt), initialLease + 1500);
      return { allowed: true };
    },
  });
  assert.equal(run.status, 'completed');
  assert.deepEqual(phases, ['onStarted', 'pre_step', 'pre_action', 'post_output']);
  assert.equal(Date.parse(run.leaseExpiresAt), initialLease + 1500);
});

for (const phase of ['onStarted', 'pre_step', 'post_output']) {
  test(`a replacement run fences the original attempt during ${phase}`, async () => {
    const repository = new InMemoryRoomRepository();
    let now = Date.parse('2026-07-14T12:00:00.000Z');
    const invocations = [];
    const runtime = new DefaultAgentRuntime();
    runtime.registerProvider('checkpoint-provider', {
      run: async (_agent, _input, context) => {
        invocations.push(context.runId);
        return { status: 'completed', output: 'Draft from ' + context.runId };
      },
    });
    const options = {
      repository,
      runtime,
      clock: () => new Date(now),
      runTimeoutMs: 1000,
    };
    const { service, room, task } = await roomWithTask(runtime, 'draft', options);
    const replacementService = new RoomService(options);
    const taskArgs = ['tenant-1', room.id, task.id];
    let firstRunId;
    let replacement;
    const recover = async (run) => {
      firstRunId = run.id;
      now += 3000;
      replacement = await replacementService.runTask(...taskArgs);
    };

    await assert.rejects(
      service.runTask(...taskArgs, {
        onStarted: phase === 'onStarted' ? ({ run }) => recover(run) : undefined,
        onCheckpoint: phase === 'onStarted'
          ? undefined
          : async ({ run, checkpoint }) => {
            if (checkpoint === phase) await recover(run);
            return { allowed: true };
          },
      }),
      { code: 'CONFLICT', message: phase === 'post_output' ? /completion lease/ : /execution lease/ },
    );

    assert.equal(replacement.status, 'completed');
    assert.deepEqual(
      invocations,
      phase === 'post_output' ? [firstRunId, replacement.id] : [replacement.id],
    );
    const state = await service.getRoomState(...taskArgs.slice(0, 2));
    assert.deepEqual(state.runs.map(({ id, status }) => [id, status]), [
      [firstRunId, 'failed'],
      [replacement.id, 'completed'],
    ]);
    assert.deepEqual(state.artifacts.map(({ provenance }) => provenance.runId), [replacement.id]);
    assert.deepEqual(
      state.events.filter(({ type }) => type === 'task_run_failed').map(({ payload }) => payload.runId),
      [firstRunId],
    );
  });
}

test('the dispatch fence rejects a lease that expired during pre_step without a replacement', async () => {
  let now = Date.parse('2026-07-14T12:00:00.000Z');
  const runtime = new DefaultAgentRuntime();
  let invocationCount = 0;
  runtime.registerProvider('checkpoint-provider', {
    run: async () => {
      invocationCount += 1;
      return { status: 'completed', output: 'Draft' };
    },
  });
  const { service, room, task } = await roomWithTask(runtime, 'draft', {
    clock: () => new Date(now),
    runTimeoutMs: 1000,
  });
  const args = ['tenant-1', room.id, task.id];
  await assert.rejects(service.runTask(...args, {
    onCheckpoint: async ({ checkpoint, run }) => {
      if (checkpoint === 'pre_step') now = Date.parse(run.leaseExpiresAt);
      return { allowed: true };
    },
  }), { code: 'CONFLICT', message: /execution lease/ });
  assert.equal(invocationCount, 0);
  const failed = await service.getRoomState(...args.slice(0, 2));
  assert.equal(failed.runs[0].status, 'failed');
  assert.equal(failed.tasks[0].status, 'failed');
  assert.equal(failed.artifacts.length, 0);

  const retry = await service.runTask(...args);
  assert.equal(invocationCount, 1);
  assert.equal(retry.status, 'completed');
});

test('protected Room tasks fail closed before invoking a provider without pre_action support', async () => {
  let providerCalls = 0;
  const runtime = new DefaultAgentRuntime();
  runtime.registerProvider('checkpoint-provider', {
    run: async () => {
      providerCalls += 1;
      return { status: 'completed', output: 'unsafe' };
    },
  });
  const { service, room, task } = await roomWithTask(runtime);
  await assert.rejects(
    service.runTask('tenant-1', room.id, task.id),
    /requires a pre_action checkpoint-capable Runtime/
  );
  assert.equal(providerCalls, 0);
  const state = await service.getRoomState('tenant-1', room.id);
  assert.equal(state.tasks[0].status, 'failed');
  assert.equal(state.runs[0].status, 'failed');
});

test('checkpoint denial prevents provider continuation and fails the Room run', async () => {
  let afterCheckpoint = false;
  const runtime = new DefaultAgentRuntime();
  runtime.registerProvider('checkpoint-provider', {
    supportedCheckpoints: ['pre_action'],
    run: async (_agent, _input, context) => {
      await context.checkpoint({ checkpoint: 'pre_action' });
      afterCheckpoint = true;
      return { status: 'completed', output: 'unsafe' };
    },
  });
  const { service, room, task } = await roomWithTask(runtime);
  await assert.rejects(
    service.runTask('tenant-1', room.id, task.id, {
      onCheckpoint: async ({ checkpoint }) =>
        checkpoint === 'pre_action'
          ? { allowed: false, reason: 'human intervention rejected the action' }
          : { allowed: true },
    }),
    /human intervention rejected/
  );
  assert.equal(afterCheckpoint, false);
});

test('intervention-aware checkpoint drains applicable interventions before continuing', async () => {
  let revision = 2;
  let dispatches = 0;
  const handler = new InterventionAwareRoomRunCheckpointHandler(
    {
      getSession: async () => ({ revision }),
    },
    {
      dispatchNext: async () => {
        dispatches += 1;
        if (dispatches > 1) return null;
        revision += 2;
        return {
          interventions: [{ status: 'applied' }],
        };
      },
    }
  );
  assert.deepEqual(
    await handler.handle({
      tenantId: 'tenant-1',
      roomId: 'room-1',
      sessionId: 'execution-1',
      runId: 'run-1',
      checkpoint: 'pre_step',
    }),
    { allowed: true }
  );
  assert.equal(dispatches, 2);
});
