# @agentplat/model

Provider-neutral contracts for direct model generation and streaming.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/model@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

Use this layer for simple chat or text-generation providers. It intentionally
does not own an agent loop, tool execution, approvals, handoffs, persistence or
Room lifecycle. Those concerns remain in `@agentplat/runtime` and
`@agentplat/rooms`.

Provider SDKs belong in separate adapter packages. Applications that do not
install those packages do not inherit their dependencies.

## Reported token usage

When a provider reports cache counts, `cachedInputTokens` and
`cacheCreationInputTokens` are subsets of `inputTokens`. Omitted counts mean
the adapter has no count for that category. A reported zero is preserved.

`priceModelUsage(usage, price)` prices one reported model call in integer USD
micros using caller-supplied rates in USD micros per million tokens. Provide a
read or creation rate whenever the corresponding reported count is positive.
Supply rates for the actual model and request tier. The function prices token
usage from the response. Provider invoice reconciliation remains with the host.
For a Chat Completions-compatible endpoint that supports final streaming usage,
set `includeStreamUsage: true` on the adapter.
