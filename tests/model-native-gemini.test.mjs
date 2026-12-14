import assert from 'node:assert/strict';
import test from 'node:test';
import { GeminiModelAdapter } from '../packages/model-gemini/dist/index.js';

const context = { tenant: { tenantId: 'tenant' } };
const request = { messages: [{ role: 'user', content: 'List the items.' }] };
const usageMetadata = { promptTokenCount: 9, candidatesTokenCount: 4 };
const usage = { inputTokens: 9, outputTokens: 4, totalTokens: 13 };

function adapterWithFetch(fetch) {
  return new GeminiModelAdapter({
    apiKey: 'test',
    strictOptions: true,
    baseURL: 'https://gemini.example.invalid/v1beta',
    defaultModel: 'test-model',
    fetch,
  });
}

function sse(...payloads) {
  return new Response(
    payloads
      .map((payload) => `data: ${JSON.stringify(payload)}\r\n\r\n`)
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } }
  );
}

test('native Gemini sends the same generation config for REST and SSE', async () => {
  const cases = [
    [undefined, undefined],
    [{ responseFormat: 'text' }, undefined],
    [{ responseFormat: 'text', maxOutputTokens: 12 }, { maxOutputTokens: 12 }],
    [{ responseFormat: 'json' }, { responseMimeType: 'application/json' }],
    [
      { responseFormat: 'json', maxOutputTokens: 12 },
      { maxOutputTokens: 12, responseMimeType: 'application/json' },
    ],
  ];
  for (const [options, generationConfig] of cases) {
    const requests = [];
    const adapter = adapterWithFetch(async (url, init) => {
      requests.push({ url, method: init.method, body: JSON.parse(init.body) });
      return url.endsWith('?alt=sse')
        ? sse({ candidates: [{ finishReason: 'STOP' }] })
        : Response.json({});
    });
    await adapter.generate({ ...request, options }, context);
    await Array.fromAsync(adapter.stream({ ...request, options }, context));

    const modelURL = 'https://gemini.example.invalid/v1beta/models/test-model';
    const body = {
      contents: [{ role: 'user', parts: [{ text: 'List the items.' }] }],
      ...(generationConfig ? { generationConfig } : {}),
    };
    assert.deepEqual(requests, [
      { url: `${modelURL}:generateContent`, method: 'POST', body },
      {
        url: `${modelURL}:streamGenerateContent?alt=sse`,
        method: 'POST',
        body,
      },
    ]);
  }
});

test('native Gemini preserves JSON text and reports token truncation in REST and SSE', async () => {
  const deltas = ['{"items":', '[1,'];
  const terminal = { candidates: [{ finishReason: 'MAX_TOKENS' }] };
  const content = deltas.join('');
  const adapter = adapterWithFetch(async (url) =>
    url.endsWith('?alt=sse')
      ? sse(
          ...deltas.map((text) => ({
            candidates: [{ content: { parts: [{ text }] } }],
          })),
          terminal,
          { usageMetadata }
        )
      : Response.json({
          candidates: [
            {
              ...terminal.candidates[0],
              content: { parts: [{ text: content }] },
            },
          ],
          usageMetadata,
        })
  );
  const jsonRequest = { ...request, options: { responseFormat: 'json' } };
  const result = {
    model: 'test-model',
    content,
    finishReason: 'length',
    usage,
  };
  assert.deepEqual(await adapter.generate(jsonRequest, context), result);
  assert.deepEqual(
    await Array.fromAsync(adapter.stream(jsonRequest, context)),
    [
      { type: 'started', model: 'test-model' },
      ...deltas.map((content) => ({ type: 'text_delta', content })),
      { type: 'completed', result },
    ]
  );
});

test('native Gemini normalizes candidate termination and prompt blocks in REST and SSE', async () => {
  const cases = [
    [{ candidates: [{ finishReason: 'STOP' }] }, 'stop'],
    [{ candidates: [{ finishReason: 'CONTINUATION' }] }, 'length'],
    [{ candidates: [{ finishReason: 'SAFETY' }] }, 'content_filter'],
    [{ candidates: [{ finishReason: 'RECITATION' }] }, 'content_filter'],
    [{ candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] }, 'error'],
    [{ candidates: [{ finishReason: 'UNEXPECTED_TOOL_CALL' }] }, 'error'],
    [
      { candidates: [{ finishReason: 'FINISH_REASON_UNSPECIFIED' }] },
      'unknown',
    ],
    [{ candidates: [{ finishReason: 'FUTURE_REASON' }] }, 'unknown'],
    [{ candidates: [{}] }, 'unknown'],
    [{ promptFeedback: { blockReason: 'SAFETY' } }, 'content_filter'],
    [
      { promptFeedback: { blockReason: 'BLOCK_REASON_UNSPECIFIED' } },
      'unknown',
    ],
    [{}, 'unknown'],
  ];
  for (const [payload, finishReason] of cases) {
    const adapter = adapterWithFetch(async (url) =>
      url.endsWith('?alt=sse')
        ? sse(payload, { candidates: [] })
        : Response.json(payload)
    );
    const result = { model: 'test-model', content: '', finishReason };
    const message = JSON.stringify(payload);
    assert.deepEqual(await adapter.generate(request, context), result, message);
    if (
      finishReason === 'unknown' &&
      payload.candidates?.[0]?.finishReason !== 'FUTURE_REASON'
    ) {
      await assert.rejects(
        Array.fromAsync(adapter.stream(request, context)),
        /ended before a finish or block reason/,
        message
      );
      continue;
    }
    const events = await Array.fromAsync(adapter.stream(request, context));
    assert.deepEqual(events.at(-1), { type: 'completed', result }, message);
  }
});
