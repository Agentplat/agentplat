import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AgentPlat,
  createAgentplat,
  mapChatMessages,
} from '@agentplat/framework';
import { ChatAgentProvider, DefaultAgentRuntime } from '@agentplat/runtime';

const capabilities = {
  tools: true,
  vision: true,
  streaming: true,
  structuredOutput: true,
};
const response = { content: 'Final response', finishReason: 'stop' };
const multimodal = {
  instructions: 'Review the image and the tool response.',
  input: [
    { role: 'user', content: 'Please review.' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'The reference image' },
        {
          type: 'image_url',
          url: 'https://example.test/image.png',
          detail: 'low',
        },
      ],
    },
    {
      role: 'tool',
      content: 'One match',
      name: 'lookup',
      toolCallId: 'call-a',
    },
    { task: 'draft' },
  ],
};

test('the portable mapper preserves text, image parts and the tool response ID through the facade', async () => {
  const requests = [];
  const adapter = {
    id: 'portable-chat',
    capabilities,
    async generate(request) {
      requests.push(request);
      return response;
    },
    async *stream(request) {
      requests.push(request);
      yield { type: 'completed', result: response };
    },
  };
  const client = createAgentplat({
    adapter,
    chatOptions: { messageMapper: mapChatMessages },
  });
  assert.equal((await client.quickRun(multimodal)).output, 'Final response');
  for await (const event of client.stream(multimodal)) {
    if (event.type === 'completed')
      assert.equal(event.content, 'Final response');
  }
  const expected = [
    { role: 'developer', content: multimodal.instructions },
    ...multimodal.input.slice(0, 3),
    { role: 'user', content: '{"task":"draft"}' },
  ];
  assert.deepEqual(
    requests.map(({ messages }) => messages),
    [expected, expected]
  );
});

test('the configured facade preserves image and tool reply fields on the Chat Completions wire', async () => {
  let body;
  const agent = AgentPlat.configure({
    provider: 'ollama',
    model: 'synthetic-model',
    instructions: multimodal.instructions,
    config: {
      temperature: 0,
      maxOutputTokens: 16,
      stop: ['END'],
      responseFormat: 'json',
    },
    capabilities: {
      generationOptions: {
        temperature: true,
        maxOutputTokens: true,
        stop: true,
        responseFormat: ['text', 'json'],
        metadata: false,
      },
    },
    chatOptions: {
      messageMapper: mapChatMessages,
      strictGenerationOptions: true,
    },
    fetch: async (_url, init) => {
      body = JSON.parse(init.body);
      return Response.json({
        choices: [
          { message: { content: 'Example answer' }, finish_reason: 'stop' },
        ],
      });
    },
  });
  assert.equal((await agent.run(multimodal.input)).output, 'Example answer');
  const { messages } = body;
  assert.equal(messages[1].content, 'Please review.');
  assert.deepEqual(messages[2].content[1], {
    type: 'image_url',
    image_url: { url: 'https://example.test/image.png', detail: 'low' },
  });
  assert.equal(messages[3].tool_call_id, 'call-a');
  assert.equal(messages[3].name, 'lookup');
  assert.equal(body.temperature, 0);
  assert.equal(body.max_completion_tokens, 16);
  assert.deepEqual(body.stop, ['END']);
  assert.deepEqual(body.response_format, { type: 'json_object' });
});

test('incompatible adapters fail before model I/O for image and tool messages', async () => {
  for (const [feature, reason] of [
    ['vision', /image messages/],
    ['tools', /tool messages/],
  ]) {
    const adapter = {
      id: 'limited-chat',
      capabilities: { ...capabilities, [feature]: false },
      async generate() {
        assert.fail('Unexpected model call');
      },
      async *stream() {
        assert.fail('Unexpected model stream');
      },
    };
    const client = createAgentplat({
      platforms: {
        chat: { adapter, chatOptions: { messageMapper: mapChatMessages } },
      },
    });
    await assert.rejects(client.quickRun(multimodal), reason);
    await assert.rejects(async () => {
      for await (const _event of client.stream(multimodal)) {
      }
    }, reason);
  }
});

test('portable tool responses require a call ID', async () => {
  await assert.rejects(
    AgentPlat.quickRun({
      ...multimodal,
      input: [{ role: 'tool', content: 'Example' }],
      adapter: {
        id: 'unused',
        capabilities,
        async generate() {
          assert.fail('Unexpected model call');
        },
      },
      chatOptions: { messageMapper: mapChatMessages },
    }),
    /toolCallId/
  );
});

const generationConfig = {
  temperature: 0,
  maxOutputTokens: 16,
  stop: ['END'],
  responseFormat: 'json',
  metadata: { purpose: 'test' },
};
const run = {
  instructions: 'Summarize.',
  input: 'Example',
  config: generationConfig,
};

test('strict generation options reach both adapter entry points when declared', async () => {
  const requests = [];
  const adapter = {
    id: 'generation-test',
    capabilities: {
      ...capabilities,
      generationOptions: {
        temperature: true,
        maxOutputTokens: true,
        stop: true,
        responseFormat: ['text', 'json'],
        metadata: true,
      },
    },
    async generate(request) {
      requests.push(request);
      return response;
    },
    async *stream(request) {
      requests.push(request);
      yield { type: 'completed', result: response };
    },
  };
  const client = createAgentplat({
    adapter,
    chatOptions: { strictGenerationOptions: true },
  });
  await client.quickRun(run);
  for await (const _event of client.stream(run)) {
  }
  assert.deepEqual(
    requests.map(({ options }) => options),
    [generationConfig, generationConfig]
  );
});

test('strict generation options diagnose unsupported, undeclared and invalid fields', async () => {
  const base = {
    id: 'generation-test',
    async generate() {
      assert.fail('Unexpected model call');
    },
  };
  for (const field of Object.keys(generationConfig)) {
    const adapter = {
      ...base,
      capabilities: {
        ...capabilities,
        generationOptions: {
          temperature: true,
          maxOutputTokens: true,
          stop: true,
          responseFormat: ['text', 'json'],
          metadata: true,
          [field]: field === 'responseFormat' ? [] : false,
        },
      },
    };
    const client = createAgentplat({
      adapter,
      chatOptions: { strictGenerationOptions: true },
    });
    await assert.rejects(
      client.quickRun(run),
      new RegExp(`has not declared support.*"${field}"`)
    );
  }
  const client = createAgentplat({
    adapter: { ...base, capabilities },
    chatOptions: { strictGenerationOptions: true },
  });
  await assert.rejects(
    client.quickRun({ ...run, config: { stop: ['END'] } }),
    /has not declared support.*"stop"/
  );
  for (const [field, value] of [
    ['temperature', '0'],
    ['maxOutputTokens', 0],
    ['stop', [1]],
    ['responseFormat', 'yaml'],
    ['metadata', []],
  ]) {
    await assert.rejects(
      client.quickRun({ ...run, config: { [field]: value } }),
      new RegExp(`Invalid model generation option "${field}"`)
    );
  }
});

test('legacy request mapping remains permissive and forwards configured stop sequences', async () => {
  let observed;
  const adapter = {
    id: 'legacy-test',
    capabilities,
    async generate(request) {
      observed = request;
      return response;
    },
  };
  const runtime = new DefaultAgentRuntime();
  runtime.registerProvider('chat', new ChatAgentProvider(adapter));
  await createAgentplat({ runtime }).quickRun({
    ...multimodal,
    config: { temperature: 'invalid', stop: ['END'] },
  });
  assert.deepEqual(observed.options, { stop: ['END'] });
  assert.deepEqual(observed.messages[2], {
    role: 'user',
    content: JSON.stringify(multimodal.input[1]),
  });
  assert.deepEqual(observed.messages[3], {
    role: 'tool',
    content: 'One match',
  });
});

function provider(output) {
  return { run: async () => ({ status: 'completed', output }) };
}

test('runtime registration uses the same normalized key for strict insert, replace and legacy upsert', async () => {
  const runtime = new DefaultAgentRuntime();
  runtime.registerProviderStrict(' Chat ', provider('initial'));
  assert.throws(
    () => runtime.registerProviderStrict('cHaT', provider('duplicate')),
    /already registered/
  );
  assert.throws(
    () => runtime.replaceProvider('missing', provider('new')),
    /No provider registered/
  );
  assert.throws(
    () => runtime.registerProviderStrict('  ', provider('invalid')),
    /platform is required/
  );
  const client = createAgentplat({ runtime });
  assert.equal((await client.quickRun(run)).output, 'initial');
  runtime.replaceProvider(' CHAT ', provider('replacement'));
  assert.equal((await client.quickRun(run)).output, 'replacement');
  runtime.registerProvider(' chAT ', provider('legacy upsert'));
  assert.equal((await client.quickRun(run)).output, 'legacy upsert');
});

test('strict facade detects injected providers before mutating the registry and allows replacement', async () => {
  const runtime = new DefaultAgentRuntime();
  runtime.registerProvider(' Chat ', provider('injected'));
  const strictProviderRegistration = true;
  assert.throws(
    () =>
      createAgentplat({
        runtime,
        strictProviderRegistration,
        platform: ' CHAT ',
        provider: provider('new'),
        platforms: { fallback: { provider: provider('fallback') } },
      }),
    /configured more than once/
  );
  assert.equal(runtime.hasProvider('fallback'), false);
  const client = createAgentplat({ runtime, strictProviderRegistration });
  assert.throws(
    () =>
      client.registerPlatform(' cHaT ', { provider: provider('duplicate') }),
    /configured more than once/
  );
  assert.equal((await client.quickRun(run)).output, 'injected');
  client.replacePlatform(' CHAT ', { provider: provider('explicit') });
  assert.equal((await client.quickRun(run)).output, 'explicit');
  assert.throws(
    () => client.replacePlatform('missing', { provider: provider('missing') }),
    /No provider registered/
  );
  const legacy = createAgentplat({
    runtime,
    platform: ' CHAT ',
    provider: provider('legacy facade'),
  });
  assert.equal((await legacy.quickRun(run)).output, 'legacy facade');
  assert.throws(
    () => legacy.registerPlatform('chat', { provider: provider('duplicate') }),
    /configured more than once/
  );
});
