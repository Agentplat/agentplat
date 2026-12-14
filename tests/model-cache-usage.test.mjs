import assert from "node:assert/strict";
import test from "node:test";
import { priceModelUsage } from "@agentplat/model";
import { priceRoomPlannerUsage } from "@agentplat/rooms";
import { ChatAgentProvider } from "@agentplat/runtime";
import { OpenAICompatibleModelAdapter } from "@agentplat/model-openai-compatible";
import { AnthropicModelAdapter } from "@agentplat/model-anthropic";
import { GeminiModelAdapter } from "@agentplat/model-gemini";

const context = { tenant: { tenantId: "tenant" } };
const request = {
  messages: [{ role: "user", content: "Check reported usage." }],
};
const sse = (...events) =>
  new Response(
    events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join("") +
      "data: [DONE]\n\n",
  );
const providerSse = (...events) =>
  new Response(
    events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join(""),
  );

async function modelStream(adapter) {
  for await (const event of adapter.stream(request, context)) {
    if (event.type === "completed") return event.result;
  }
  assert.fail("Expected a completed event");
}

test("compatible adapter reports cached input on generation, streaming and runtime completion", async () => {
  const usage = {
    prompt_tokens: 100,
    completion_tokens: 10,
    total_tokens: 110,
    prompt_tokens_details: { cached_tokens: 60 },
  };
  const adapter = new OpenAICompatibleModelAdapter({
    baseURL: "https://model.example.test/v1",
    defaultModel: "model-a",
    includeStreamUsage: true,
    fetch: async (_, { body }) => {
      const input = JSON.parse(body);
      if (!input.stream) {
        assert.equal(input.stream_options, undefined);
        return Response.json({
          model: "model-a",
          usage,
          choices: [{ message: { content: "OK" } }],
        });
      }
      assert.deepEqual(input.stream_options, { include_usage: true });
      return sse(
        { choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] },
        { usage, choices: [] },
      );
    },
  });
  const expected = {
    inputTokens: 100,
    outputTokens: 10,
    totalTokens: 110,
    cachedInputTokens: 60,
  };
  assert.deepEqual((await adapter.generate(request, context)).usage, expected);
  assert.deepEqual((await modelStream(adapter)).usage, expected);
  const provider = new ChatAgentProvider(adapter);
  const runtime = await provider.run(
    { id: "agent", name: "Agent", platform: "model" },
    { input: "Check usage." },
    { ...context, agentId: "agent", runId: "run" },
  );
  assert.deepEqual(runtime.result.usage, expected);
});

test("compatible streaming request stays portable by default and preserves an explicit zero", async () => {
  const adapter = new OpenAICompatibleModelAdapter({
    baseURL: "https://model.example.test/v1",
    defaultModel: "model-a",
    fetch: async (_, { body }) => {
      assert.equal(JSON.parse(body).stream_options, undefined);
      return sse(
        { choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] },
        {
          usage: {
            prompt_tokens: 3,
            completion_tokens: 1,
            prompt_tokens_details: { cached_tokens: 0 },
          },
        },
      );
    },
  });
  assert.equal((await modelStream(adapter)).usage.cachedInputTokens, 0);
});

test("native cache measurements preserve provider-specific input semantics", async () => {
  const anthropic = new AnthropicModelAdapter({
    apiKey: "test",
    defaultModel: "model-a",
    fetch: async (_, { body }) =>
      JSON.parse(body).stream
        ? providerSse(
            {
              type: "message_start",
              message: {
                usage: {
                  input_tokens: 7,
                  cache_read_input_tokens: 19,
                  cache_creation_input_tokens: 13,
                  output_tokens: 1,
                },
              },
            },
            { type: "message_delta", usage: { output_tokens: 3 } },
            { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 5 } },
            { type: "message_stop" },
          )
        : Response.json({
            usage: {
              input_tokens: 7,
              cache_read_input_tokens: 19,
              cache_creation_input_tokens: 13,
              output_tokens: 5,
            },
          }),
  });
  const normalized = {
    inputTokens: 39,
    outputTokens: 5,
    cachedInputTokens: 19,
    cacheCreationInputTokens: 13,
    totalTokens: 44,
  };
  assert.deepEqual(
    (await anthropic.generate(request, context)).usage,
    normalized,
  );
  assert.deepEqual((await modelStream(anthropic)).usage, normalized);
  const gemini = new GeminiModelAdapter({
    apiKey: "test",
    defaultModel: "model-b",
    fetch: async (url) =>
      String(url).includes("streamGenerateContent")
        ? providerSse(
            {
              usageMetadata: {
                promptTokenCount: 80,
                cachedContentTokenCount: 60,
              },
            },
            { usageMetadata: { candidatesTokenCount: 10 } },
            { candidates: [{ finishReason: "STOP" }] },
          )
        : Response.json({
            usageMetadata: {
              promptTokenCount: 80,
              cachedContentTokenCount: 60,
              candidatesTokenCount: 10,
            },
          }),
  });
  const geminiUsage = {
    inputTokens: 80,
    outputTokens: 10,
    cachedInputTokens: 60,
    totalTokens: 90,
  };
  assert.deepEqual(
    (await gemini.generate(request, context)).usage,
    geminiUsage,
  );
  assert.deepEqual((await modelStream(gemini)).usage, geminiUsage);
});

test("prices uncached, cached, written and output tokens without double counting", () => {
  const usage = {
    inputTokens: 100,
    outputTokens: 10,
    cachedInputTokens: 60,
    cacheCreationInputTokens: 20,
  };
  const price = {
    inputMicrosPerMillion: 2_000_000,
    outputMicrosPerMillion: 10_000_000,
    cachedInputMicrosPerMillion: 200_000,
    cacheCreationInputMicrosPerMillion: 3_000_000,
  };
  assert.equal(priceModelUsage(usage, price), 212);
  assert.equal(
    priceModelUsage(
      { inputTokens: 1, outputTokens: 0 },
      { inputMicrosPerMillion: 1, outputMicrosPerMillion: 0 },
    ),
    1,
  );
  assert.throws(
    () =>
      priceModelUsage(usage, {
        ...price,
        cachedInputMicrosPerMillion: undefined,
      }),
    /cachedInputMicrosPerMillion/,
  );
  assert.throws(
    () => priceModelUsage({ ...usage, cachedInputTokens: 90 }, price),
    /exceed inputTokens/,
  );
  assert.throws(
    () => priceModelUsage({ ...usage, outputTokens: undefined }, price),
    /outputTokens/,
  );
});

test("Planner pricing shares cache accounting, rounding and integer bounds", () => {
  const usage = {
    inputTokens: 100,
    outputTokens: 10,
    cachedInputTokens: 60,
    cacheCreationInputTokens: 20,
  };
  const legacy = { inputMicrosPerMillion: 2_000_000, outputMicrosPerMillion: 10_000_000 };
  const cache = {
    ...legacy,
    cachedInputMicrosPerMillion: 200_000,
    cacheCreationInputMicrosPerMillion: 3_000_000,
  };
  const unit = { inputMicrosPerMillion: 1_000_000, outputMicrosPerMillion: 1_000_000 };
  const maximum = Number.MAX_SAFE_INTEGER;
  const roundingUsage = { inputTokens: 2, outputTokens: 1, cachedInputTokens: 1 };
  const roundingPrices = {
    inputMicrosPerMillion: 600_000,
    outputMicrosPerMillion: 600_000,
    cachedInputMicrosPerMillion: 600_000,
  };
  for (const [reported, price, costMicros] of [
    [usage, cache, 212],
    [roundingUsage, roundingPrices, 2],
    [{ inputTokens: maximum - 1, outputTokens: 1 }, unit, maximum],
    [{ inputTokens: 0, outputTokens: 0 }, unit, 0],
  ]) {
    assert.equal(priceModelUsage(reported, price), costMicros);
    assert.deepEqual(priceRoomPlannerUsage(reported, price), {
      inputTokens: reported.inputTokens,
      outputTokens: reported.outputTokens,
      costMicros,
    });
  }
  assert.equal(priceRoomPlannerUsage(usage, legacy).costMicros, 300);
  assert.equal(priceModelUsage({ inputTokens: 100, outputTokens: 10 }, legacy), 300);
  for (const price of [priceModelUsage, priceRoomPlannerUsage]) {
    assert.throws(() => price({ inputTokens: maximum, outputTokens: 1 }, unit), /safe integer/);
    assert.throws(() => price({ inputTokens: 1 }, unit));
    assert.throws(() => price({ ...usage, cachedInputTokens: null }, cache));
    assert.throws(() => price({ ...usage, cachedInputTokens: 90 }, cache), /exceed inputTokens/);
    assert.throws(() => price(usage, { ...cache, cacheCreationInputMicrosPerMillion: undefined }),
      /cacheCreationInputMicrosPerMillion/);
    assert.throws(() => price(usage, { ...cache, outputMicrosPerMillion: undefined }));
  }
});
