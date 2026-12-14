# @agentplat/model-anthropic

Native, SDK-free adapter for Anthropic's Messages API. Supply `apiKey` or an
execution-scoped `anthropicApiKey`; the adapter never reads environment variables.

## Installation

```sh
npm install --save-exact @agentplat/model-anthropic@latest
```

Use the same exact release version for every AgentPlat package in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md) for version selection.

## Generation and streaming

The Messages adapter sends `temperature`, `maxOutputTokens` and `stop` as
`temperature`, `max_tokens` and `stop_sequences`. It supports text output.
Set `strictOptions: true` to reject unsupported generation options before
sending a request. Successful streams end on `message_stop` and use the
same normalized finish reasons as generation.
