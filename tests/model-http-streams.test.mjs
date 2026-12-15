import assert from 'node:assert/strict';
import test from 'node:test';
import { anthropic } from '@agentplat/model-anthropic';
import { gemini } from '@agentplat/model-gemini';
import { openAICompatible } from '@agentplat/model-openai-compatible';

const request = { messages: [{ role: 'user', content: 'Test' }] };
const context = { tenant: { tenantId: 'test' } };
const model = 'fixture-model';
const frame = (value, delimiter = '\r\n') =>
  'data: ' +
  (typeof value === 'string' ? value : JSON.stringify(value)) +
  delimiter.repeat(2);

function streamed(wire) {
  const bytes = new TextEncoder().encode(wire);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    })
  );
}

async function collect(adapter, events, operationContext = context) {
  for await (const event of adapter.stream(request, operationContext))
    events.push(event);
}

function client(factory, wire, body = {}) {
  return factory({
    apiKey: 'synthetic-key',
    defaultModel: model,
    fetch: async (url, init) =>
      JSON.parse(init.body).stream ||
      String(url).includes('streamGenerateContent')
        ? streamed(wire)
        : Response.json(body),
  });
}

const messageStop = frame({ type: 'message_stop' });
const chatDone = frame('[DONE]');
const anthropicText = (text) => ({
  type: 'content_block_delta',
  delta: { type: 'text_delta', text },
});
const chatChunk = (content, finish_reason = null) => ({
  choices: [{ delta: { content }, finish_reason }],
});
const geminiChunk = (text, finishReason) => ({
  candidates: [{ content: { parts: [{ text }] }, finishReason }],
});

for (const [wireReason, expected, content] of [
  ['end_turn', 'stop', 'Café'],
  ['max_tokens', 'length', 'Café'],
  ['refusal', 'content_filter', ''],
  ['future_reason', 'unknown', ''],
]) {
  test(`Anthropic preserves ${wireReason} in generation and streaming`, async () => {
    const start = frame({
      type: 'message_start',
      message: { id: 'msg-fixture', model },
    });
    const terminal = frame({
      type: 'message_delta',
      delta: { stop_reason: wireReason },
    });
    const adapter = client(
      anthropic,
      start + frame(anthropicText(content)) + terminal + messageStop,
      {
        id: 'msg-fixture',
        model,
        content: [{ type: 'text', text: content }],
        stop_reason: wireReason,
      }
    );
    const events = [];
    await collect(adapter, events);
    assert.deepEqual(
      events.map(({ type }) => type),
      content
        ? ['started', 'text_delta', 'completed']
        : ['started', 'completed']
    );
    const generated = await adapter.generate(request, context);
    assert.deepEqual(events.at(-1).result, generated);
    assert.equal(generated.finishReason, expected);
    if (expected === 'unknown')
      assert.equal(generated.metadata.providerFinishReason, wireReason);
  });
}

test('Chat Completions assembles multi-line frames and retains the reason through a usage tail', async () => {
  const adapter = client(
    openAICompatible,
    ': heartbeat\r\n\r\ndata: {"choices":\r\ndata: [{"delta":{"content":"Café"},"finish_reason":null}]}\r\n\r\n' +
      frame(chatChunk('', 'length')) +
      frame({
        choices: [{ delta: {}, finish_reason: null }],
        usage: { completion_tokens: 3 },
      }) +
      chatDone,
    { choices: [{ message: { content: 'Café' }, finish_reason: 'length' }] }
  );
  const events = [];
  await collect(adapter, events);
  assert.deepEqual(
    events.map(({ type }) => type),
    ['started', 'text_delta', 'completed']
  );
  assert.equal(events[1].content, 'Café');
  assert.equal(
    events[2].result.finishReason,
    (await adapter.generate(request, context)).finishReason
  );
  assert.equal(events[2].result.usage.outputTokens, 3);
});

for (const [name, factory, first] of [
  ['Anthropic', anthropic, frame(anthropicText('part'))],
  ['Chat Completions', openAICompatible, frame(chatChunk('part'))],
  ['Gemini', gemini, frame(geminiChunk('part'))],
]) {
  for (const [failure, tail] of [
    [
      'provider error',
      frame({ type: 'error', error: { type: 'overloaded_error' } }) + chatDone,
    ],
    ['missing terminal event', ''],
    ['incomplete frame', 'data: {"partial":'],
  ]) {
    test(`${name} reports one failure for ${failure}`, async () => {
      const adapter = client(factory, first + tail);
      const events = [];
      await assert.rejects(collect(adapter, events));
      assert.deepEqual(
        events.map(({ type }) => type),
        ['started', 'text_delta', 'failed']
      );
    });
  }
}

test('a Chat Completions endpoint can close on a fully framed finish reason', async () => {
  const reason = 'future_reason';
  const compatible = (options) =>
    openAICompatible({ ...options, baseURL: 'https://fixture.example/v1' });
  const adapter = client(compatible, frame(chatChunk('', reason), '\r'), {
    choices: [{ message: {}, finish_reason: reason }],
  });
  const events = [];
  await collect(adapter, events);
  assert.deepEqual(
    events.map(({ type }) => type),
    ['started', 'completed']
  );
  const generated = await adapter.generate(request, context);
  assert.deepEqual(events.at(-1).result, generated);
  assert.equal(generated.finishReason, 'unknown');
  assert.equal(generated.metadata.providerFinishReason, reason);
});

test('Gemini accepts a fully framed prompt block with a following usage event', async () => {
  const adapter = client(
    gemini,
    frame({ promptFeedback: { blockReason: 'SAFETY' } }) +
      frame({ usageMetadata: { promptTokenCount: 2 } })
  );
  const events = [];
  await collect(adapter, events);
  assert.deepEqual(
    events.map(({ type }) => type),
    ['started', 'completed']
  );
  assert.equal(events.at(-1).result.content, '');
  assert.equal(events.at(-1).result.usage.inputTokens, 2);
});

test('abort during a stalled provider stream cancels its body and emits one failure', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const adapter = openAICompatible({
    apiKey: 'synthetic-key',
    defaultModel: model,
    fetch: async () =>
      new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        })
      ),
  });
  const stream = adapter.stream(request, {
    ...context,
    signal: controller.signal,
  });
  const it = stream[Symbol.asyncIterator]();
  assert.equal((await it.next()).value.type, 'started');
  const next = it.next();
  controller.abort(new Error('fixture abort'));
  assert.deepEqual((await next).value, {
    type: 'failed',
    errorMessage: 'fixture abort',
  });
  await assert.rejects(it.next(), /fixture abort/);
  assert.equal((await it.next()).done, true);
  assert.equal(cancelled, true);
});

for (const [factory, payload, expected, supportedFormat, streamWire] of [
  [
    anthropic,
    { stop_reason: 'end_turn' },
    { temperature: 0, max_tokens: 3, stop_sequences: ['END'] },
    'text',
    messageStop,
  ],
  [
    openAICompatible,
    { choices: [{}] },
    {
      temperature: 0,
      max_completion_tokens: 3,
      stop: ['END'],
      response_format: { type: 'json_object' },
    },
    'json',
    frame(chatChunk('', 'stop')) + chatDone,
  ],
  [
    gemini,
    {},
    { generationConfig: { maxOutputTokens: 3 } },
    'text',
    frame(geminiChunk('', 'STOP')),
  ],
]) {
  test(`${factory.name} declares and validates its options before both transports`, async () => {
    const calls = [];
    const adapter = factory({
      apiKey: 'synthetic-key',
      defaultModel: model,
      strictOptions: true,
      fetch: async (url, init) => {
        const body = JSON.parse(init.body);
        const streaming =
          body.stream || String(url).includes('streamGenerateContent');
        calls.push(body);
        return streaming ? streamed(streamWire) : Response.json(payload);
      },
    });
    const support = adapter.capabilities.generationOptions;
    const configured = {
      ...(support.temperature ? { temperature: 0 } : {}),
      maxOutputTokens: 3,
      ...(support.stop ? { stop: ['END'] } : {}),
      responseFormat: supportedFormat,
    };
    const allowed = { ...request, options: configured };
    await adapter.generate(allowed, context);
    await Array.fromAsync(adapter.stream(allowed, context));
    assert.equal(calls.length, 2);
    for (const wire of calls) {
      for (const [key, value] of Object.entries(expected))
        assert.deepEqual(wire[key], value);
    }
    const unsupported = {
      ...request,
      options: { metadata: { fixture: true } },
    };
    await assert.rejects(adapter.generate(unsupported, context), {
      code: 'VALIDATION_ERROR',
      message: /metadata/,
    });
    const stream = adapter.stream(unsupported, context)[Symbol.asyncIterator]();
    assert.equal((await stream.next()).value.type, 'failed');
    await assert.rejects(stream.next(), {
      code: 'VALIDATION_ERROR',
      message: /metadata/,
    });
    assert.equal(calls.length, 2);
  });
}

test('strict compatible options honor configured model limits before resolving credentials', async () => {
  const adapter = openAICompatible({
    defaultModel: model,
    strictOptions: true,
    capabilities: {
      structuredOutput: false,
      generationOptions: {
        temperature: false,
        maxOutputTokens: true,
        stop: false,
        responseFormat: ['text'],
        metadata: false,
      },
    },
    apiKeyResolver: () =>
      assert.fail('must validate before resolving credentials'),
    fetch: async () => assert.fail('must validate before contacting provider'),
  });
  await assert.rejects(
    adapter.generate(
      {
        ...request,
        options: { temperature: 0, stop: [], responseFormat: 'json' },
      },
      context
    ),
    {
      code: 'VALIDATION_ERROR',
      message: /temperature, stop, responseFormat=json/,
    }
  );
});

test('portable execution example selects all four documented routes', async () => {
  const { runPortableModelExample } =
    await import('../examples/portable-model-execution/demo.mjs');
  const results = await runPortableModelExample();
  assert.deepEqual(
    results.map(({ protocol }) => protocol),
    [
      'Anthropic Messages',
      'Gemini GenerateContent',
      'Gemini Chat Completions',
      'Local Ollama Chat Completions',
    ]
  );
});

test('the default OpenAI endpoint requires a DONE frame even after a finish reason', async () => {
  const events = [];
  await assert.rejects(
    collect(client(openAICompatible, frame(chatChunk('part', 'stop'))), events),
    /finalized/
  );
  assert.deepEqual(
    events.map(({ type }) => type),
    ['started', 'text_delta', 'failed']
  );
});

test('Chat Completions emits assembled tool calls only after protocol completion', async () => {
  const delta = (toolCall, finish_reason = null) =>
    frame({ choices: [{ delta: { tool_calls: [toolCall] }, finish_reason }] });
  const wire =
    delta({
      index: 0,
      id: 'call-fixture',
      function: { name: 'record_color', arguments: '{"color":' },
    }) +
    delta(
      {
        index: 0,
        function: { arguments: '"green"}' },
      },
      'tool_calls'
    ) +
    chatDone;
  const events = [];
  await collect(client(openAICompatible, wire), events);
  assert.deepEqual(
    events.map(({ type }) => type),
    ['started', 'tool_call', 'completed']
  );
  assert.deepEqual(events[1].call, {
    id: 'call-fixture',
    name: 'record_color',
    arguments: { color: 'green' },
  });
  assert.deepEqual(events[2].result.toolCalls, [events[1].call]);
  assert.equal(events[2].result.finishReason, 'tool_calls');
});

test('a partial frame after a compatible endpoint finish is still a failure', async () => {
  const compatible = (options) =>
    openAICompatible({ ...options, baseURL: 'https://fixture.example/v1' });
  const events = [];
  await assert.rejects(
    collect(
      client(compatible, frame(chatChunk('part', 'stop')) + 'data: [DO'),
      events
    ),
    { code: 'ADAPTER_ERROR', message: /inside an SSE frame/ }
  );
  assert.deepEqual(
    events.map(({ type }) => type),
    ['started', 'text_delta', 'failed']
  );
});

test('compatible EOF with requested usage requires a usage report at or after the finish reason', async () => {
  const compatible = (options) =>
    openAICompatible({
      ...options,
      baseURL: 'https://fixture.example/v1',
      includeStreamUsage: true,
    });
  const final = frame(chatChunk('', 'stop'));
  const early = frame({
    ...chatChunk('part'),
    usage: { completion_tokens: 1 },
  });
  const events = [];
  await assert.rejects(
    collect(client(compatible, early + final), events),
    /finalized/
  );
  assert.deepEqual(
    events.map(({ type }) => type),
    ['started', 'text_delta', 'failed']
  );
  const closed = [];
  await collect(
    client(
      compatible,
      early + final + frame({ choices: [], usage: { completion_tokens: 2 } })
    ),
    closed
  );
  assert.equal(closed.at(-1).result.usage.outputTokens, 2);
});
