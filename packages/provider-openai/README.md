# `@agentplat/provider-openai`

OpenAI Agents SDK adapter for `@agentplat/runtime`.

## Installation

```sh
npm install --save-exact @agentplat/provider-openai@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

The adapter creates an isolated SDK runner for every execution. Supply credentials
through `RuntimeExecutionContext.credentials` or an `apiKeyResolver`; it does not
mutate the process-wide OpenAI configuration.

```ts
import { OpenAIAgentProvider } from "@agentplat/provider-openai";
import { DefaultAgentRuntime } from "@agentplat/runtime";

const runtime = new DefaultAgentRuntime();
runtime.registerProvider("openai", new OpenAIAgentProvider());

const result = await runtime.run(
  {
    id: "agent-1",
    tenantId: "tenant-1",
    name: "Support agent",
    platform: "openai",
    modelName: "gpt-5.4-mini",
    instructions: "Answer concisely.",
  },
  { input: "Hello" },
  {
    agentId: "agent-1",
    tenant: { tenantId: "tenant-1" },
    credentials: { openaiApiKey: process.env.OPENAI_API_KEY! },
  },
);
```

Never store API keys in agent definitions or metadata.
