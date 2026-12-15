# @agentplat/model-gemini

Native, SDK-free adapter for Gemini's GenerateContent API. Supply `apiKey` or an
execution-scoped `geminiApiKey`; the adapter never reads environment variables.

## Installation

```sh
npm install --save-exact @agentplat/model-gemini@latest
```

Keep all `@agentplat/*` packages on the same release version. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md).

## Native GenerateContent

Set `ModelRequest.options.responseFormat` to `'json'` to request JSON text from
the Gemini API in generation or streaming. The result content is a string, and
streaming deltas can be partial JSON. Check `finishReason` before consuming the
document. A token limit is reported as `'length'`. An unrecognized reason or a
missing reason in a non-streaming response yields `'unknown'`. A stream that ends
without an explicit finish or block reason fails as incomplete.

For Gemini through the OpenAI-compatible Chat Completions endpoint, use
[`@agentplat/model-openai-compatible`](../model-openai-compatible/).

## Gemini Nano in Chrome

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
