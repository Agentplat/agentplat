import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { anthropic } from '@agentplat/model-anthropic';
import { gemini } from '@agentplat/model-gemini';
import { chatModel } from '@agentplat/model-openai-compatible';

const model = 'fixture-model';
const apiKey = 'synthetic-key';
const openAIResponse = {
  choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
};

function simulatedFetch(url, checkBody, response, headers = {}) {
  return async (input, init) => {
    assert.equal(input, url);
    assert.equal(init.method, 'POST');
    assert.equal(
      init.headers['Content-Type'] ?? init.headers['content-type'],
      'application/json'
    );
    for (const [name, value] of Object.entries(headers)) {
      assert.equal(init.headers[name], value);
    }
    checkBody(JSON.parse(init.body));
    return Response.json(response);
  };
}

export async function runPortableModelExample() {
  const routes = [
    {
      protocol: 'Anthropic Messages',
      id: 'anthropic',
      adapter: anthropic({
        defaultModel: model,
        apiKey,
        fetch: simulatedFetch(
          'https://api.anthropic.com/v1/messages',
          (body) => {
            assert.equal(body.model, model);
            assert.equal(body.messages[0].content, 'Reply with OK.');
            assert.equal(body.stream, false);
            assert.ok(body.max_tokens > 0);
          },
          { content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' },
          { 'x-api-key': apiKey }
        ),
      }),
    },
    {
      protocol: 'Gemini GenerateContent',
      id: 'gemini',
      adapter: gemini({
        defaultModel: model,
        apiKey,
        fetch: simulatedFetch(
          'https://generativelanguage.googleapis.com/v1beta/models/fixture-model:generateContent',
          (body) =>
            assert.equal(body.contents[0].parts[0].text, 'Reply with OK.'),
          {
            candidates: [
              { content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' },
            ],
          },
          { 'x-goog-api-key': apiKey }
        ),
      }),
    },
    {
      protocol: 'Gemini Chat Completions',
      id: 'openai-compatible',
      adapter: chatModel({
        provider: 'gemini',
        defaultModel: model,
        apiKey,
        fetch: simulatedFetch(
          'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
          checkChatBody,
          openAIResponse,
          { Authorization: 'Bearer synthetic-key' }
        ),
      }),
    },
    {
      protocol: 'Local Ollama Chat Completions',
      id: 'openai-compatible',
      adapter: chatModel({
        provider: 'ollama',
        defaultModel: model,
        fetch: simulatedFetch(
          'http://localhost:11434/v1/chat/completions',
          checkChatBody,
          openAIResponse,
          { Authorization: undefined }
        ),
      }),
    },
  ];
  const results = [];
  for (const { id, protocol, adapter } of routes) {
    assert.equal(adapter.id, id);
    const result = await adapter.generate(
      { messages: [{ role: 'user', content: 'Reply with OK.' }] },
      { tenant: { tenantId: 'example' } }
    );
    assert.equal(result.content, 'OK');
    results.push({ protocol, content: result.content });
  }
  return results;
}

function checkChatBody(body) {
  assert.equal(body.model, model);
  assert.equal(body.messages[0].content, 'Reply with OK.');
  assert.equal(body.stream, false);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  for (const { protocol, content } of await runPortableModelExample()) {
    console.log(protocol + ' → ' + content);
  }
}
