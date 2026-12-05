import { randomUUID } from "node:crypto";
import {
  BedrockAgentCoreClient,
  InvokeCodeInterpreterCommand,
  StartCodeInterpreterSessionCommand,
  StopCodeInterpreterSessionCommand,
} from "@aws-sdk/client-bedrock-agentcore";
import { Browser } from "bedrock-agentcore/browser";
import { chromium } from "playwright";
import {
  createAgentCoreBrowserReadAdapter,
  InMemoryToolRegistry,
  registerAgentCoreCodeTool,
  registerSourceReadTool,
  ScopedSourceReader,
} from "@agentplat/tools";

const region = process.env.AWS_REGION;
const codeInterpreterIdentifier = process.env.AGENTCORE_CODE_INTERPRETER_ID;
if (!region || !codeInterpreterIdentifier) {
  throw new Error("Set AWS_REGION and AGENTCORE_CODE_INTERPRETER_ID");
}
const client = new BedrockAgentCoreClient({ region, maxAttempts: 1 });
const scope = {
  tenantId: "example-tenant",
  actorId: "example-owner",
  agentId: "example-agent",
};
const tenant = { tenantId: scope.tenantId, actor: { actorId: scope.actorId } };
const address = { sourceId: "public-web", resourceId: "example-home" };
const target = "https://example.com/";
const approvedScript = { language: "python", code: "print(sum([10, 20, 12]))" };

const read = createAgentCoreBrowserReadAdapter({
  async fetchPage(url, init) {
    if (String(url) !== target) throw new Error("URL lacks an egress grant");
    return fetch(url, init);
  },
  async start(signal) {
    signal.throwIfAborted();
    const service = new Browser({ region });
    await service.startSession({ sessionName: randomUUID(), timeout: 120 });
    try {
      signal.throwIfAborted();
      const { url, headers } = await service.generateWebSocketUrl();
      signal.throwIfAborted();
      const browser = await chromium.connectOverCDP(url, {
        headers,
        timeout: 10_000,
      });
      return {
        browser,
        async stop() {
          try {
            await browser.close();
          } finally {
            await service.stopSession();
          }
        },
      };
    } catch (error) {
      await service.stopSession();
      throw error;
    }
  },
});

const registry = new InMemoryToolRegistry();
await registerSourceReadTool(
  registry,
  new ScopedSourceReader(scope, {
    timeoutMs: 30_000,
    resolveGrant: async (_, input) =>
      input.sourceId === address.sourceId &&
      input.resourceId === address.resourceId
        ? { scope, address, target, kind: "browser", adapter: read }
        : undefined,
  }),
);

await registerAgentCoreCodeTool(registry, {
  scope,
  authorize: async (_, script) =>
    script.language === approvedScript.language &&
    script.code === approvedScript.code,
  async start(signal) {
    const { sessionId } = await client.send(
      new StartCodeInterpreterSessionCommand({
        codeInterpreterIdentifier,
        name: randomUUID(),
        sessionTimeoutSeconds: 120,
      }),
      { abortSignal: signal },
    );
    if (!sessionId)
      throw new Error("AWS did not return a Code Interpreter session");
    return {
      async *execute(script, executionSignal) {
        const response = await client.send(
          new InvokeCodeInterpreterCommand({
            codeInterpreterIdentifier,
            sessionId,
            name: "executeCode",
            arguments: { language: script.language, code: script.code },
          }),
          { abortSignal: executionSignal },
        );
        if (!response.stream)
          throw new Error("AWS did not return a result stream");
        let hasResult = false;
        for await (const event of response.stream) {
          if (
            !event.result ||
            event.result.isError === true ||
            (event.result.structuredContent?.exitCode ?? 0) !== 0
          ) {
            throw new Error("AgentCore Code Interpreter returned an error");
          }
          hasResult = true;
          for (const block of event.result.content ?? []) {
            if (block.type === "text" && typeof block.text === "string")
              yield block.text;
          }
        }
        if (!hasResult)
          throw new Error("AgentCore returned no execution result");
      },
      async stop() {
        await client.send(
          new StopCodeInterpreterSessionCommand({
            codeInterpreterIdentifier,
            sessionId,
          }),
          { abortSignal: AbortSignal.timeout(10_000) },
        );
      },
    };
  },
});

try {
  for (const [toolId, input] of [
    ["source_read", address],
    ["run_script", approvedScript],
  ]) {
    const tool = await registry.get(toolId);
    const result = await tool.handler.invoke(input, { tenant, toolId });
    if (!result.ok) throw new Error(result.errorMessage);
    console.log(toolId, result.value);
  }
} finally {
  client.destroy();
}
