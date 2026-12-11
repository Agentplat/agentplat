import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChromeGeminiNanoModelAdapter } from '../packages/model-gemini/dist/chrome.js';

const context = { tenant: { tenantId: 'test' } };
const request = {
  messages: [
    { role: 'system', content: 'Respond in English.' },
    { role: 'user', content: 'My name is Sam.' },
    { role: 'assistant', content: 'Hello.' },
    { role: 'user', content: [{ type: 'text', text: 'What is my name?' }] },
  ],
};

function mockLanguageModel(t, api) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'LanguageModel');
  Object.defineProperty(globalThis, 'LanguageModel', {
    value: api,
    configurable: true,
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'LanguageModel', previous);
    else delete globalThis.LanguageModel;
  });
}

function makeSession(t) {
  const state = { calls: [], destroyed: 0, canceled: 0 };
  mockLanguageModel(t, {
    async availability(options) {
      assert.deepEqual(options.expectedInputs, [
        { type: 'text', languages: ['en'] },
      ]);
      assert.deepEqual(options.expectedOutputs, options.expectedInputs);
      return 'downloadable';
    },
    async create(options) {
      state.calls.push(options);
      options.monitor?.({
        addEventListener(type, listener) {
          assert.equal(type, 'downloadprogress');
          listener({ loaded: 0.4 });
        },
      });
      return {
        destroy() {
          state.destroyed += 1;
        },
        promptStreaming(input, { signal }) {
          assert.equal(input, 'What is my name?');
          assert.equal(signal, options.signal);
          let index = 0;
          const chunks = ['Hello, ', 'Sam.'];
          return new ReadableStream(
            {
              pull(controller) {
                signal?.throwIfAborted();
                if (index === chunks.length) controller.close();
                else controller.enqueue(chunks[index++]);
              },
              cancel() {
                state.canceled += 1;
              },
            },
            { highWaterMark: 0 },
          );
        },
      };
    },
  });
  return state;
}

test('reports unavailable without Chrome and rejects unsupported input before opening a session', async (t) => {
  mockLanguageModel(t, undefined);
  const adapter = new ChromeGeminiNanoModelAdapter();
  assert.equal(await adapter.availability(), 'unavailable');
  await assert.rejects(adapter.prepare(), /Prompt API is unavailable/);
  await assert.rejects(
    adapter.generate(
      { ...request, options: { responseFormat: 'json' } },
      context,
    ),
    /plain-text/,
  );
  await assert.rejects(
    adapter.generate(
      { messages: [{ role: 'tool', content: 'data' }] },
      context,
    ),
    /end with a user/,
  );
});

test('prepares Chrome, maps conversation history, emits text deltas and releases sessions', async (t) => {
  const native = makeSession(t);
  const adapter = new ChromeGeminiNanoModelAdapter();
  assert.equal(await adapter.availability(), 'downloadable');
  const progress = [];
  await adapter.prepare({
    onDownloadProgress: (fraction) => progress.push(fraction),
  });
  assert.deepEqual(progress, [0.4]);

  const events = [];
  for await (const event of adapter.stream(request, context)) events.push(event);
  const result = {
    model: 'gemini-nano',
    content: 'Hello, Sam.',
    finishReason: 'unknown',
  };
  assert.deepEqual(events, [
    { type: 'started', model: 'gemini-nano' },
    { type: 'text_delta', content: 'Hello, ' },
    { type: 'text_delta', content: 'Sam.' },
    { type: 'completed', result },
  ]);
  assert.deepEqual(
    native.calls[1].initialPrompts,
    request.messages.slice(0, -1),
  );
  assert.deepEqual(await adapter.generate(request, context), result);
  assert.equal(native.destroyed, 3);
});

test('releases the Chrome stream and session when a consumer stops reading', async (t) => {
  const native = makeSession(t);
  const adapter = new ChromeGeminiNanoModelAdapter();
  for await (const event of adapter.stream(request, context)) {
    if (event.type === 'text_delta') break;
  }
  assert.equal(native.canceled, 1);
  assert.equal(native.destroyed, 1);
});

test('propagates abort without opening another Chrome session', async (t) => {
  const native = makeSession(t);
  const adapter = new ChromeGeminiNanoModelAdapter();
  const abort = new AbortController();
  const stream = adapter.stream(request, { ...context, signal: abort.signal });
  assert.equal((await stream.next()).value.type, 'started');
  assert.equal((await stream.next()).value.type, 'text_delta');
  abort.abort();
  assert.equal((await stream.next()).value.type, 'failed');
  await assert.rejects(stream.next(), { name: 'AbortError' });
  await assert.rejects(
    adapter.generate(request, { ...context, signal: abort.signal }),
    { name: 'AbortError' },
  );
  assert.equal(native.calls.length, 1);
  assert.equal(native.destroyed, 1);
});
