import assert from "node:assert/strict";
import test from "node:test";
import { priceModelUsage } from "@agentplat/model";
import { createBedrockConverseModel } from "../dist/index.js";

const context = { tenant: { tenantId: "tenant-test" } };
const modelId = "model-test";
const messages = [
  { role: "system", content: "Use the supplied record." },
  { role: "user", content: "The window starts at noon." },
  { role: "assistant", content: "Window recorded." },
  { role: "user", content: "When does it start?" },
];

test("maps a bounded text request and keeps cache points ahead of the current turn", async () => {
  const controller = new AbortController();
  const model = createBedrockConverseModel({
    modelId,
    cachePrompt: true,
    async converse(input, signal) {
      assert.equal(signal, controller.signal);
      assert.deepEqual(input, {
        modelId,
        system: [
          { text: messages[0].content },
          { cachePoint: { type: "default" } },
        ],
        messages: [
          {
            role: "user",
            content: [
              { text: messages[1].content },
              { cachePoint: { type: "default" } },
            ],
          },
          { role: "assistant", content: [{ text: messages[2].content }] },
          { role: "user", content: [{ text: messages[3].content }] },
        ],
        inferenceConfig: {
          maxTokens: 8,
          temperature: 0.3,
          stopSequences: ["\n"],
        },
      });
      return {
        output: { message: { content: [{ text: "At " }, { text: "noon." }] } },
        stopReason: "end_turn",
        usage: {
          inputTokens: 200,
          outputTokens: 20,
          totalTokens: 1520,
          cacheReadInputTokens: 1200,
          cacheWriteInputTokens: 100,
        },
      };
    },
  });
  const result = await model.generate(
    {
      messages,
      options: { maxOutputTokens: 8, temperature: 0.3, stop: ["\n"] },
    },
    { ...context, signal: controller.signal },
  );
  assert.deepEqual(result, {
    model: modelId,
    content: "At noon.",
    finishReason: "stop",
    usage: {
      inputTokens: 1500,
      outputTokens: 20,
      totalTokens: 1520,
      cachedInputTokens: 1200,
      cacheCreationInputTokens: 100,
    },
  });
  assert.equal(
    priceModelUsage(result.usage, {
      inputMicrosPerMillion: 1_000_000,
      outputMicrosPerMillion: 2_000_000,
      cachedInputMicrosPerMillion: 100_000,
      cacheCreationInputMicrosPerMillion: 1_250_000,
    }),
    485,
  );
});

test("keeps plain usage and maps stop reasons without enabling cache", async () => {
  const model = createBedrockConverseModel({
    modelId,
    async converse(input) {
      assert.deepEqual(input.system, [{ text: messages[0].content }]);
      return {
        stopReason: "max_tokens",
        usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
      };
    },
  });
  const result = await model.generate({ messages }, context);
  assert.equal(result.finishReason, "length");
  assert.deepEqual(result.usage, {
    inputTokens: 10,
    outputTokens: 2,
    totalTokens: 12,
  });
});

test("omits usage when provider counters are invalid or inconsistent", async () => {
  for (const usage of [
    undefined,
    { inputTokens: 3 },
    { inputTokens: 3, outputTokens: 4, cacheReadInputTokens: -1 },
    {
      inputTokens: 3,
      outputTokens: 4,
      cacheWriteInputTokens: 2,
      totalTokens: 10,
    },
  ]) {
    const model = createBedrockConverseModel({
      modelId,
      async converse() {
        return { usage };
      },
    });
    const result = await model.generate({ messages }, context);
    assert.equal(result.usage, undefined);
  }
});

test("rejects unsupported roles and options before transport", async () => {
  const model = createBedrockConverseModel({
    modelId,
    async converse() {
      assert.fail("transport should be untouched");
    },
  });
  await assert.rejects(
    model.generate({ model: "other", messages }, context),
    /configured model/,
  );
  await assert.rejects(
    model.generate({ messages, options: { responseFormat: "json" } }, context),
    /text generation/,
  );
  await assert.rejects(
    model.generate(
      { messages: [messages[1], messages[0], messages[3]] },
      context,
    ),
    /system instructions/,
  );
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(
    model.generate({ messages }, { ...context, signal: abort.signal }),
    { name: "AbortError" },
  );
});
