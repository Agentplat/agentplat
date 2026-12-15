import assert from 'node:assert/strict';
import test from 'node:test';

import { createAgentplat } from '@agentplat/framework';
import { InMemoryRoomRepository } from '@agentplat/rooms';

async function roomTask(
  providerOptions,
  taskOutputAcceptance,
  stepId = 'draft'
) {
  const tenantId = 'tenant-a';
  const { rooms } = createAgentplat({
    tenant: { tenantId },
    rooms: { repository: new InMemoryRoomRepository(), taskOutputAcceptance },
    ...providerOptions,
  });
  const room = await rooms.createRoom(tenantId, {
    title: 'Draft review',
    goal: 'Produce a draft for review',
  });
  const participant = await rooms.addParticipant(tenantId, room.id, {
    type: 'agent',
    displayName: 'Writer',
    role: 'writer',
    permissions: ['task.run'],
    runtime: { platform: 'chat' },
  });
  const task = await rooms.createTask(tenantId, room.id, {
    stepId,
    assignedParticipantId: participant.id,
    instruction: 'Write the draft.',
    expectedOutput: 'Draft',
    expectedArtifactKind: 'note',
  });
  return {
    run: (hooks) => rooms.runTask(tenantId, room.id, task.id, hooks),
    state: () => rooms.getRoomState(tenantId, room.id),
  };
}

function model(result) {
  return {
    adapter: {
      id: 'synthetic-chat',
      capabilities: {
        tools: true,
        vision: false,
        streaming: false,
        structuredOutput: false,
      },
      async generate() {
        return result;
      },
    },
  };
}

const toolCalls = [{ id: 'call-a', name: 'lookup', arguments: {} }];

for (const [label, result, reason] of [
  ['error', { content: '', finishReason: 'error' }, /finishReason: error/],
  [
    'truncation',
    { content: 'Partial', finishReason: 'length' },
    /finishReason: length/,
  ],
  [
    'filter',
    { content: 'Partial', finishReason: 'content_filter' },
    /finishReason: content_filter/,
  ],
  [
    'unknown',
    { content: 'Partial', finishReason: 'unknown' },
    /finishReason: unknown/,
  ],
  [
    'tool continuation',
    { content: '', finishReason: 'tool_calls', toolCalls },
    /finishReason: tool_calls/,
  ],
  [
    'pending tool call',
    { content: 'Partial', finishReason: 'stop', toolCalls },
    /pending .*tool calls/,
  ],
  ['empty text', { content: ' \n', finishReason: 'stop' }, /delivery is empty/],
]) {
  test(`strict Room task rejects ${label} at the post-output boundary`, async () => {
    const { run, state } = await roomTask(model(result), 'strict');
    const checkpoints = [];
    await assert.rejects(
      run({
        onCheckpoint: async ({ checkpoint }) => {
          checkpoints.push(checkpoint);
          return { allowed: true };
        },
      }),
      reason
    );
    assert.deepEqual(checkpoints, ['pre_step', 'post_output']);
    const actual = await state();
    assert.equal(actual.tasks[0].status, 'failed');
    assert.equal(actual.runs[0].status, 'failed');
    assert.deepEqual(actual.artifacts, []);
    assert.ok(actual.events.some((event) => event.type === 'task_run_failed'));
    assert.ok(
      !actual.events.some((event) => event.type === 'task_run_completed')
    );
  });
}

test('strict task selection accepts a final draft and keeps human review explicit', async () => {
  const selectAcceptance = (task) =>
    task.stepId === 'draft' ? 'strict' : 'legacy';
  const { run, state } = await roomTask(
    model({ content: 'Final draft', finishReason: 'stop', toolCalls: [] }),
    selectAcceptance
  );
  assert.equal((await run()).status, 'completed');
  const actual = await state();
  assert.equal(actual.tasks[0].status, 'completed');
  assert.equal(actual.artifacts[0].status, 'draft');
  assert.equal(actual.artifacts[0].versions[0].content, 'Final draft');
  const partial = model({ content: 'Partial', finishReason: 'length' });
  const strict = await roomTask(partial, selectAcceptance);
  await assert.rejects(strict.run(), /finishReason: length/);
  const legacy = await roomTask(partial, selectAcceptance, 'outline');
  assert.equal((await legacy.run()).status, 'completed');
});

test('strict tasks validate the artifact content that will be persisted', async () => {
  const synthetic = (content) => ({
    provider: {
      async run() {
        return {
          status: 'completed',
          output: 'Summary',
          result: { artifact: { content } },
        };
      },
    },
  });
  const structured = await roomTask(
    synthetic({ findings: ['Example finding'] }),
    'strict'
  );
  await structured.run();
  assert.deepEqual(
    (await structured.state()).artifacts[0].versions[0].content,
    { findings: ['Example finding'] }
  );
  const empty = await roomTask(synthetic({}), 'strict');
  await assert.rejects(empty.run(), /delivery is empty/);
  assert.deepEqual((await empty.state()).artifacts, []);
});

test('legacy Room tasks and standalone tool continuations retain completion semantics', async () => {
  const options = model({ content: '', finishReason: 'tool_calls', toolCalls });
  const { run, state } = await roomTask(options);
  assert.equal((await run()).status, 'completed');
  assert.equal((await state()).artifacts[0].versions[0].content, '');

  const client = createAgentplat(options);
  const result = await client.quickRun({
    instructions: 'Look up the example.',
    input: 'Example',
  });
  assert.equal(result.status, 'completed');
  assert.equal(result.result.finishReason, 'tool_calls');
  assert.deepEqual(result.result.toolCalls, toolCalls);
});
