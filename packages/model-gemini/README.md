# @agentplat/model-gemini

Native, SDK-free adapter for Gemini's GenerateContent API. Supply `apiKey` or an
execution-scoped `geminiApiKey`; the adapter never reads environment variables.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/model-gemini@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.


## Gemini Nano in Chrome (source preview)

The browser-only subpath `@agentplat/model-gemini/chrome` provides
`ChromeGeminiNanoModelAdapter`, an English text adapter for Chrome's
on-device [Prompt API](https://developer.chrome.com/docs/ai/prompt-api).
It supports provider-neutral streaming, cancellation and complete responses
without credentials or a hosted inference API. The root export remains the
native cloud GenerateContent adapter.

Use `availability()` to detect support and call `prepare()` from a user gesture
to download the model if needed. Pass the conversation via
`ModelRequest.messages` on every call, ending with a user message. The adapter
opens and releases a browser session for each request. It supports a single
leading system or developer instruction and plain-text user and assistant
messages. Generation uses Chrome's defaults. Token usage and finish reason
are not reported by Chrome through this integration.

Build from this repository to try the
[English local chat](../../examples/chrome-local-chat/).
