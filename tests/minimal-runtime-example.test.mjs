import assert from 'node:assert/strict';
import test from 'node:test';

import { createAgentplat } from '@agentplat/framework';
import { DefaultAgentRuntime } from '@agentplat/runtime';
import { MockAgentProvider } from '@agentplat/runtime-mock';

import { createDirectMockAgent } from '../examples/minimal-runtime.mjs';

const input = { instructions: '  Reply briefly.  ', input: 'Hello' };
const fixedTime = '2026-01-01T12:00:00.000Z';
const fakeCredential = 'synthetic-provider-value';
const policies = {
  mode: 'quick_run',
  tools: 'denied',
  externalWrites: 'denied',
};

function compareClients(providerFactory, options = {}) {
  const make = (create) => {
    const calls = [];
    const provider = providerFactory();
    const wrapped = {
      run(...args) {
        calls.push(['run', ...args]);
        return provider.run(...args);
      },
      ...(provider.stream && {
        stream(...args) {
          calls.push(['stream', ...args]);
          return provider.stream(...args);
        },
      }),
    };
    const ids = ['generated-agent', 'generated-run'];
    const client = create(wrapped, {
      clock: () => new Date(fixedTime),
      idGenerator: () => {
        assert.ok(ids.length, 'Unexpected ID generation');
        return ids.shift();
      },
      ...options,
    });
    return { client, calls, ids };
  };

  return [
    make((provider, options) =>
      createAgentplat({ platform: 'mock', provider, ...options }),
    ),
    make((provider, options) => {
      const runtime = new DefaultAgentRuntime();
      runtime.registerProvider('mock', provider);
      return createDirectMockAgent(runtime, options);
    }),
  ];
}

test('direct runtime maps the same provider arguments and results with isolated tenant credentials', async () => {
  const credentials = { provider: fakeCredential };
  const tenant = { tenantId: 'tenant-a', userId: 'user-a' };
  const [facade, direct] = compareClients(
    () =>
      new MockAgentProvider({
        responses: [
          {
            output: 'Synthetic reply',
            result: { label: 'greeting' },
            metadata: { public: true },
          },
        ],
      }),
    { tenant, credentials },
  );
  const signal = new AbortController().signal;
  const request = {
    ...input,
    name: '  Greeter  ',
    description: 'Deterministic greeting',
    input: [{ task: { instruction: 'Say hello' } }],
    modelName: 'synthetic-model',
    config: { temperature: 0 },
    metadata: { case: 'greeting' },
    signal,
  };
  credentials.provider = 'changed-after-registration';

  const result = await direct.client.quickRun(request);
  assert.deepEqual(result, await facade.client.quickRun(request));
  assert.equal(result.runId, 'generated-run');
  assert.equal(result.status, 'completed');
  assert.deepEqual(direct.calls, facade.calls);
  const [[mode, agent, runInput, context]] = direct.calls;
  assert.equal(mode, 'run');
  assert.equal(agent.id, 'generated-agent');
  assert.equal(agent.tenantId, 'tenant-a');
  assert.equal(agent.createdAt, fixedTime);
  assert.equal(agent.updatedAt, fixedTime);
  assert.equal(agent.name, 'Greeter');
  assert.equal(agent.instructions, 'Reply briefly.');
  assert.deepEqual(runInput, {
    input: request.input,
    mode: 'invoke',
    metadata: request.metadata,
  });
  assert.deepEqual(context, {
    tenant,
    runId: result.runId,
    agentId: agent.id,
    signal,
    credentials: { provider: fakeCredential },
    policies,
    metadata: request.metadata,
  });
  assert.notStrictEqual(context.credentials, credentials);
  assert.equal(JSON.stringify(result).includes(fakeCredential), false);

  const second = compareClients(() => new MockAgentProvider(), {
    tenant: { tenantId: 'tenant-b' },
  });
  for (const other of second) {
    await other.client.quickRun({
      ...input,
      agentId: 'agent-b',
      runId: 'run-b',
    });
    const [[, agent, , context]] = other.calls;
    assert.equal(agent.tenantId, 'tenant-b');
    assert.equal(context.tenant.tenantId, 'tenant-b');
    assert.equal(context.credentials, undefined);
    assert.equal(context.runId, 'run-b');
    assert.equal(other.ids.length, 2);
  }
  assert.deepEqual(second[0].calls, second[1].calls);
});

test('both clients preserve input validation, empty strings and provider failures', async () => {
  assert.throws(
    () =>
      compareClients(() => new MockAgentProvider(), {
        tenant: { tenantId: ' ' },
      }),
    {
      name: 'AgentPlatError',
      code: 'VALIDATION_ERROR',
      message: 'tenant.tenantId is required',
    },
  );
  assert.throws(
    () =>
      createDirectMockAgent(new DefaultAgentRuntime(), {
        tenant: { tenantId: ' ' },
      }),
    {
      name: 'AgentPlatError',
      code: 'VALIDATION_ERROR',
      message: 'tenant.tenantId is required',
    },
  );
  const clients = compareClients(
    () => new MockAgentProvider({ failAtCall: 1 }),
  );
  const failures = [];
  for (const { client, calls } of clients) {
    for (const [change, message] of [
      [{ instructions: '  ' }, 'instructions is required'],
      [{ input: [] }, 'input is required'],
      [{ input: null }, 'input is required'],
      [{ input: {} }, 'input is required'],
    ]) {
      const invalid = { ...input, ...change };
      const error = {
        name: 'AgentPlatError',
        code: 'VALIDATION_ERROR',
        message,
      };
      await assert.rejects(client.quickRun(invalid), error);
      assert.throws(() => client.stream(invalid), error);
    }
    assert.equal(calls.length, 0);
    const failed = await client.quickRun({ ...input, input: '' });
    assert.equal(failed.status, 'failed');
    assert.equal(failed.errorMessage, 'Mock failure at call 1');
    assert.equal(calls[0][2].input, '');
    failures.push(failed);
  }
  assert.deepEqual(failures[0], failures[1]);

  const rejected = new Error('Synthetic provider rejection');
  for (const { client } of compareClients(() => ({
    async run() {
      throw rejected;
    },
  }))) {
    const request = { ...input, agentId: 'agent-a', runId: 'run-a' };
    await assert.rejects(
      client.quickRun(request),
      (error) => error === rejected,
    );
    await assert.rejects(Array.fromAsync(client.stream(request)), {
      code: 'ADAPTER_ERROR',
    });
  }
});

test('both clients emit the same full stream and preserve cancellation reasons', async () => {
  for (const failAtCall of [undefined, 1]) {
    const [facade, direct] = compareClients(
      () =>
        new MockAgentProvider({
          responses: ['Streamed reply'],
          streamTokens: ['Streamed ', 'reply'],
          failAtCall,
        }),
    );
    const events = await Array.fromAsync(direct.client.stream(input));
    assert.deepEqual(
      events,
      await Array.fromAsync(facade.client.stream(input)),
    );
    assert.deepEqual(direct.calls, facade.calls);
    assert.deepEqual(
      events.map(({ type }) => type),
      failAtCall
        ? ['started', 'failed']
        : ['started', 'token', 'token', 'completed'],
    );
  }

  const reason = new Error('Synthetic cancellation');
  for (const { client } of compareClients(
    () => new MockAgentProvider({ tokenDelayMs: 1_000 }),
  )) {
    const request = { ...input, agentId: 'agent-a', runId: 'run-a' };
    const aborted = AbortSignal.abort(reason);
    await assert.rejects(
      client.quickRun({ ...request, signal: aborted }),
      (error) => error === reason,
    );
    await assert.rejects(
      Array.fromAsync(client.stream({ ...request, signal: aborted })),
      (error) => error === reason,
    );

    const run = new AbortController();
    const result = client.quickRun({ ...request, signal: run.signal });
    run.abort(reason);
    await assert.rejects(result, (error) => error === reason);

    const stream = new AbortController();
    const events = client
      .stream({ ...request, signal: stream.signal })
      [Symbol.asyncIterator]();
    assert.deepEqual(await events.next(), {
      value: { type: 'started', runId: 'run-a' },
      done: false,
    });
    stream.abort(reason);
    await assert.rejects(events.next(), (error) => error === reason);
    assert.equal((await events.next()).done, true);
  }
});
