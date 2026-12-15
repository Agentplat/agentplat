import assert from 'node:assert/strict';
import test from 'node:test';
import {
  planProviderSmoke,
  runProviderSmoke,
} from '../scripts/smoke-model-providers.mjs';

test('provider smoke preflight covers the full preset cohort without exposing configuration values', () => {
  const plan = planProviderSmoke({});
  assert.deepEqual(
    plan.map(({ provider }) => provider),
    [
      'openai',
      'gemini',
      'ollama',
      'openrouter',
      'groq',
      'mistral',
      'azure',
      'bedrock',
    ]
  );
  assert.deepEqual(plan.find(({ provider }) => provider === 'azure').missing, [
    'AZURE_OPENAI_MODEL',
    'AZURE_OPENAI_API_KEY',
    'AZURE_OPENAI_BASE_URL',
  ]);
  assert.deepEqual(plan.find(({ provider }) => provider === 'ollama').missing, [
    'OLLAMA_MODEL',
  ]);
  assert.throws(() => planProviderSmoke({}, ['unknown']), /Unknown provider/);
  assert.throws(() => planProviderSmoke({}, []), /at least one/);
  assert.throws(() => planProviderSmoke({}, ['groq', 'groq']), /duplicates/);
});

test('provider smoke rejects an incomplete cohort before contacting any provider', async () => {
  const plan = planProviderSmoke(
    { GROQ_MODEL: 'model', GROQ_API_KEY: 'secret' },
    ['groq', 'azure']
  );
  await assert.rejects(
    runProviderSmoke(plan, () => assert.fail('Must not contact any provider')),
    /Configure every/
  );
});

test('provider smoke checks generation and streaming, continues after failure and omits error details', async () => {
  const plan = planProviderSmoke(
    {
      GROQ_MODEL: 'model-a',
      GROQ_API_KEY: 'secret-a',
      MISTRAL_MODEL: 'model-b',
      MISTRAL_API_KEY: 'secret-b',
    },
    ['groq', 'mistral']
  );
  const calls = [];
  const results = await runProviderSmoke(plan, (options) => ({
    async generate(request, context) {
      calls.push([options.provider, 'generate']);
      assert.ok(context.signal instanceof AbortSignal);
      assert.equal(request.messages[0].role, 'user');
      if (options.provider === 'groq') throw new Error(options.apiKey);
      return { content: 'OK' };
    },
    async *stream() {
      calls.push([options.provider, 'stream']);
      yield { type: 'completed', result: { content: 'OK' } };
    },
  }));
  assert.deepEqual(results, [
    { provider: 'groq', status: 'failed' },
    { provider: 'mistral', status: 'passed' },
  ]);
  assert.deepEqual(calls, [
    ['groq', 'generate'],
    ['mistral', 'generate'],
    ['mistral', 'stream'],
  ]);
  assert.doesNotMatch(JSON.stringify(results), /secret/);
});

test('provider smoke rejects streams without a nonempty completed result', async () => {
  const plan = planProviderSmoke({ OLLAMA_MODEL: 'local' }, ['ollama']);
  for (const events of [
    [],
    [{ type: 'failed' }],
    [{ type: 'completed', result: { content: '' } }],
  ]) {
    const results = await runProviderSmoke(plan, () => ({
      async generate() {
        return { content: 'OK' };
      },
      async *stream() {
        yield* events;
      },
    }));
    assert.deepEqual(results, [{ provider: 'ollama', status: 'failed' }]);
  }
});

test('selected probes exercise Chat Completions tool, JSON and image request shapes independently', async () => {
  const { chatModel } = await import('@agentplat/model-openai-compatible');
  const plan = planProviderSmoke({ OLLAMA_MODEL: 'fixture-model' }, ['ollama']);
  const seen = [];
  const results = await runProviderSmoke(
    plan,
    (options) =>
      chatModel({
        ...options,
        fetch: async (url, init) => {
          assert.equal(url, 'http://localhost:11434/v1/chat/completions');
          const body = JSON.parse(init.body);
          assert.equal(body.model, 'fixture-model');
          if (body.stream) {
            seen.push('stream');
            return new Response(
              'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
            );
          }
          const completion = (message, finish_reason = 'stop') =>
            Response.json({ choices: [{ message, finish_reason }] });
          if (body.tools) {
            seen.push('tools');
            assert.equal(
              body.tools[0].function.parameters.properties.color.type,
              'string'
            );
            return completion(
              {
                tool_calls: [
                  {
                    id: 'call-fixture',
                    function: {
                      name: 'record_color',
                      arguments: '{"color":"green"}',
                    },
                  },
                ],
              },
              'tool_calls'
            );
          }
          if (body.response_format) {
            seen.push('json');
            assert.deepEqual(body.response_format, { type: 'json_object' });
            return completion({ content: '{"color":"green"}' });
          }
          const content = body.messages[0].content;
          if (Array.isArray(content)) {
            const color = seen.includes('red') ? 'blue' : 'red';
            seen.push(color);
            assert.match(content[1].image_url.url, /^data:image\/png;base64,/);
            return completion({ content: color });
          }
          seen.push('text');
          return completion({ content: 'OK' });
        },
      }),
    ['tools', 'json', 'vision']
  );
  assert.deepEqual(seen, ['text', 'stream', 'tools', 'json', 'red', 'blue']);
  assert.deepEqual(results, [
    {
      provider: 'ollama',
      textAndStream: 'passed',
      status: 'passed',
      probes: { tools: 'passed', json: 'passed', vision: 'passed' },
    },
  ]);
  await assert.rejects(
    runProviderSmoke(plan, () => assert.fail(), ['constructor']),
    /Choose capabilities/
  );
});

test('an optional probe fails on invalid JSON independently of text and streaming', async () => {
  const plan = planProviderSmoke({ OLLAMA_MODEL: 'fixture-model' }, ['ollama']);
  const result = await runProviderSmoke(
    plan,
    () => ({
      async generate(request) {
        return {
          content:
            request.options?.responseFormat === 'json' ? 'invalid JSON' : 'OK',
        };
      },
      async *stream() {
        yield { type: 'completed', result: { content: 'OK' } };
      },
    }),
    ['json']
  );
  assert.deepEqual(result, [
    {
      provider: 'ollama',
      status: 'failed',
      textAndStream: 'passed',
      probes: { json: 'failed' },
    },
  ]);
});

test('custom Chat Completions probes require an explicit endpoint and keep secrets out of results', async () => {
  const env = { COMPATIBLE_MODEL: 'fixture-model' };
  assert.deepEqual(planProviderSmoke(env, ['compatible'])[0].missing, [
    'COMPATIBLE_BASE_URL',
  ]);
  const plan = planProviderSmoke(
    {
      ...env,
      COMPATIBLE_BASE_URL: 'http://127.0.0.1:8123/v1',
    },
    ['compatible']
  );
  assert.deepEqual(plan[0].missing, []);
  const { chatModel } = await import('@agentplat/model-openai-compatible');
  const urls = [];
  const results = await runProviderSmoke(plan, (options) =>
    chatModel({
      ...options,
      fetch: async (url, init) => {
        urls.push(url);
        assert.ok(!new Headers(init.headers).has('authorization'));
        const body = JSON.parse(init.body);
        assert.equal(body.model, 'fixture-model');
        if (body.stream)
          return new Response(
            'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
          );
        return Response.json({
          choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
        });
      },
    })
  );
  assert.deepEqual(results, [{ provider: 'compatible', status: 'passed' }]);
  assert.deepEqual(
    urls,
    Array(2).fill('http://127.0.0.1:8123/v1/chat/completions')
  );
});
