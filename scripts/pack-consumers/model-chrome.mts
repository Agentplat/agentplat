import type { ModelAdapter } from "@agentplat/model";
import { ChromeGeminiNanoModelAdapter } from "@agentplat/model-gemini/chrome";

let destroyed = false;
Object.defineProperty(globalThis, "LanguageModel", {
  configurable: true,
  value: {
    async availability() {
      return "available";
    },
    async create() {
      return {
        promptStreaming() {
          return new ReadableStream<string>({
            start(controller) {
              controller.enqueue("Synthetic browser response");
              controller.close();
            },
          });
        },
        destroy() {
          destroyed = true;
        },
      };
    },
  },
});

const adapter = new ChromeGeminiNanoModelAdapter() satisfies ModelAdapter;
if ((await adapter.availability()) !== "available")
  throw new Error("Prompt API availability");
const result = await adapter.generate(
  { messages: [{ role: "user", content: "Provide a synthetic response." }] },
  { tenant: { tenantId: "tenant-a" } },
);
if (result.content !== "Synthetic browser response" || !destroyed) {
  throw new Error("Prompt API generation or session cleanup failed");
}
document.body.dataset.result = "passed";
