# AgentPlat Bedrock Converse adapter

The adapter performs one synchronous text generation with Bedrock Converse.
Supply an AWS SDK transport configured with the workload's own IAM role,
an HTTPS regional Bedrock endpoint, a bounded timeout and one attempt if
the caller handles execution recovery. The adapter sends no credentials in
the model request. Tool calls, structured output, vision and streaming are
outside this text adapter.

## Installation

```sh
npm install --save-exact @agentplat/model-bedrock@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

Set `cachePrompt: true` for a model with explicit Converse caching. This adds
cache points to the leading instructions and up to two earlier user messages.
The latest user message follows the cache checkpoints. The provider applies
its own token thresholds and expiry. The caller can isolate private cache
prefixes through its verified tenant context.

The returned usage counts cache reads and writes inside total input tokens.
Use `priceModelUsage` with the model and region's input, output, cache read
and cache write rates. Usage is omitted when required provider counts are
missing or inconsistent.
