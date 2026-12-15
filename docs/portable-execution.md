# Portable model execution

AgentPlat separates direct model I/O from agent orchestration and durable Agent
Room governance:

```text
ModelAdapter
  ├── Anthropic Messages and Gemini GenerateContent
  ├── OpenAI-compatible Chat Completions, including Gemini and local Ollama
  ├── Amazon Bedrock Converse
  └── Chrome Prompt API for on-device Gemini Nano
          ↓
ChatAgentProvider or a full AgentProvider
          ↓
DefaultAgentRuntime
  ├── MultiAgentSession (ephemeral, multi-turn)
  └── RoomService (durable and governed)
```

`ModelAdapter` owns one generation or stream. It does not execute tools, run
handoff loops, persist memory or grant approvals. `AgentProvider` owns an agent
execution strategy. `MultiAgentSession` owns bounded speaker turns and transcript
assembly. `RoomService` owns tenant isolation, lifecycle, policies, context,
durable runs, artifacts and approvals.

Keeping these layers separate lets a simple application change models without
adopting an agent SDK, while advanced providers retain their native behavior.

## Choose a protocol

Run the [portable model example](../examples/portable-model-execution/demo.mjs)
from a source checkout. It asserts the adapter ID, URL, authentication header
and request body for each route using simulated Fetch responses.

```sh
corepack pnpm --filter @agentplat/model-anthropic... --filter @agentplat/model-gemini... --filter @agentplat/model-openai-compatible... build
node examples/portable-model-execution/demo.mjs
```

| Route | Adapter factory | Transport |
| --- | --- | --- |
| Anthropic native | `anthropic({ apiKey, defaultModel })` | Messages request to `/v1/messages` |
| Gemini native | `gemini({ apiKey, defaultModel })` | `generateContent` and `streamGenerateContent` |
| Gemini compatible | `chatModel({ provider: 'gemini', apiKey, defaultModel })` | Chat Completions under `/v1beta/openai` |
| Local Ollama | `chatModel({ provider: 'ollama', defaultModel })` | Chat Completions at `http://localhost:11434/v1` |

For a browser-hosted local model, use the [Chrome Gemini Nano example](../examples/chrome-local-chat/).

## Capability evidence

The declarations describe what the adapter advertises. The simulated tests in
the table exercise request encoding and response handling for fixture models.
Live support varies by exact model, endpoint and deployment configuration.

| Adapter and protocol | Declared streaming / tools / JSON / vision | Simulated model and checks | Test date | Live evidence |
| --- | --- | --- | --- | --- |
| `model-anthropic` · Messages REST/SSE | Yes / No / No / No | `fixture-model` · Text, options, finish reasons, and stream interruptions | 2026-12-12 | Unknown |
| `model-gemini` · GenerateContent REST/SSE | Yes / No / Yes / No | `fixture-model` · Text, native request routing, and stream interruptions | 2026-12-12 | Unknown |
| `model-openai-compatible` · Chat Completions | Yes / Yes / Yes / Yes, with configuration overrides | `test-model` for Azure, Bedrock, Groq and Mistral preset transport. `fixture-model` for Gemini and Ollama routing and for text, streaming, tool calls, JSON, and image handling | 2026-12-12 | Unknown |

### Local Chat Completions measurement

On 2026-12-15, three consecutive runs of the compatible adapter passed the
text, streaming, tool-call and JSON probes against Qwen2.5-0.5B-Instruct
Q4_K_M, served locally by llama.cpp build 12774. Vision was untested.
The result covers four synthetic requests per run on this one configuration.
The hosted routes above still have no live result in this matrix.

Use the [pinned model revision](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67)
and verify the SHA-256 of `qwen2.5-0.5b-instruct-q4_k_m.gguf` against
`74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db`.
Run the server on loopback and keep the weights outside the checkout.

```sh
llama-server -m "$MODEL_FILE" --host 127.0.0.1 --port 18257 -a Qwen2.5-0.5B-Instruct-Q4_K_M -c 2048 -np 1 -ngl 0 --seed 42 --temp 0 --jinja
```

In a second terminal, from the built workspace with Node 24:

```sh
unset COMPATIBLE_API_KEY
export COMPATIBLE_BASE_URL=http://127.0.0.1:18257/v1
export COMPATIBLE_MODEL=Qwen2.5-0.5B-Instruct-Q4_K_M
node scripts/smoke-model-providers.mjs --providers=compatible --capabilities=tools,json --live
```

The compatible adapter retains its existing capability defaults. Set
`capabilities` for your endpoint and selected model. Use the
[optional provider probes](../packages/model-openai-compatible/README.md#joint-provider-smoke-test)
to record a model, provider, protocol, date and probe outcomes for a real endpoint.

For direct adapter calls, set `strictOptions: true` on any of the three HTTP
adapters in the table to reject unsupported generation options before Fetch.
Read `adapter.capabilities.generationOptions` for the configured support.
Explicit `responseFormat: 'text'` uses the provider's default text mode.
The compatible adapter lets you narrow its generation options for a model.
These checks apply to the options passed to `ModelAdapter`.

## Stream completion

- Anthropic completes on a fully framed `message_stop`, after consuming the
  stop reason reported in `message_delta`.
- The default OpenAI endpoint completes on a fully framed `[DONE]` with at
  least one completion choice. Custom compatible endpoints may also close
  cleanly after a choice reports a finish reason, with final usage supplied
  when requested.
- Gemini completes at clean EOF after a candidate reports a finish reason or
  the prompt reports a block reason. The stream can carry usage frames after
  either signal.

Malformed frames, in-band errors and EOF before the protocol terminal condition
emit one `failed` event and reject the iterator. An explicit provider finish
reason outside the normalized Anthropic or Chat Completions vocabulary maps to
`unknown` and remains available in `result.metadata.providerFinishReason`.

## Direct quick run

For the simplest prompt/response use case, use the facade-only `ask` method:

```ts
import { AgentPlat } from '@agentplat/framework';

const answer = await AgentPlat.ask({
  provider: 'gemini',
  apiKey: process.env.GEMINI_API_KEY,
  model: 'gemini-2.5-flash',
  prompt: 'Summarize this proposal in three bullets.',
});
```

`ask` returns a `string` and supports the `openai`, `gemini`, `ollama`,
`openrouter`, `groq`, `mistral`, `azure`, `bedrock` and `compatible` presets.
Azure and Bedrock require an explicit `baseURL`; see the
[provider configuration guide](../packages/model-openai-compatible/README.md).
It is still one ephemeral model call:
it does not create a Room or durable audit record.

Use `quickRun` below when the caller needs normalized usage, finish reason or
full runtime output.

## Reusable advanced composition

`AgentPlat.configure` keeps provider configuration declarative as an
application grows. It returns a reusable agent with `run`, `ask`, `stream` and
`createSession` methods:

```ts
const analyst = AgentPlat.configure({
  provider: 'openai',
  apiKey: process.env.OPENAI_API_KEY,
  model: 'gpt-4.1-mini',
  instructions: 'Act as a careful market analyst.',
  tenantId: 'acme',
});

const result = await analyst.run('Evaluate this opportunity.');
for await (const event of analyst.stream('Explain your reasoning live.')) {
  // AgentStreamEvent
}

const review = analyst.createSession({
  speakers: [analystSpeaker, reviewerSpeaker],
  maxRounds: 3,
});
```

All session speakers in this configuration use `platform: 'chat'`. For
multiple models or a provider with a non-compatible protocol, use
`createAgentplat` with its public `platforms` map and custom adapters.

```ts
import { AgentPlat } from '@agentplat/framework';
import { openAICompatible } from '@agentplat/model-openai-compatible';

const result = await AgentPlat.quickRun({
  adapter: openAICompatible({
    apiKey: process.env.OPENAI_API_KEY,
    defaultModel: process.env.OPENAI_MODEL,
  }),
  instructions: 'You are a concise negotiation assistant.',
  input: 'I am interested in the car.',
});

console.log(result.output);
```

No environment variable is read implicitly by the framework or adapter. This
makes credential ownership explicit and avoids process-global tenant leakage.
`quickRun` supplies generated IDs, tenant `local`, no tool registry and a
deny-oriented policy context. It remains ephemeral and does not claim Room
audit, persistence or approvals.

## Reusable composition with Rooms

```ts
import { createAgentplat } from '@agentplat/framework';
import { openAICompatible } from '@agentplat/model-openai-compatible';
import { PostgresRoomRepository } from '@agentplat/rooms-postgres';

const agentplat = createAgentplat({
  adapter: openAICompatible({
    apiKey: process.env.OPENAI_API_KEY,
    defaultModel: process.env.OPENAI_MODEL,
  }),
  tenant: { tenantId: 'acme' },
  rooms: { repository: new PostgresRoomRepository(pool) },
});

const room = await agentplat.rooms?.createRoom('acme', {
  title: 'Launch room',
  goal: 'Prepare an approved launch brief',
});
```

Production code must derive the tenant from verified authentication rather
than user-controlled input.

## Streaming in Next.js or Fetch-compatible handlers

```ts
import { toNextSseResponse } from '@agentplat/streaming';

export async function POST(request: Request) {
  const input = await request.text();
  return toNextSseResponse(request, (signal) =>
    agentplat.stream({ instructions: 'Be concise.', input, signal })
  );
}
```

For multi-turn simulations, typed orchestration events and the browser parser,
see [multi-agent sessions](./multi-agent-sessions.md).

## Streaming in Express

```ts
import { pipeSSE } from '@agentplat/streaming';

app.post('/agent', async (request, response) => {
  await pipeSSE(
    agentplat.stream({
      instructions: 'Be concise.',
      input: request.body.input,
    }),
    response
  );
});
```

The SSE envelope is versioned and ordered. Unexpected error details are hidden
unless `exposeErrors` is enabled for local debugging. Runtime events and their
payloads must never include API keys or other credentials.

## OpenAI-compatible versus Agents SDK

The compatible adapter uses the Chat Completions HTTP format and has no SDK
dependency. Configure `baseURL` and `requireApiKey: false` for a trusted local
compatible server. Compatibility varies by server and model.

Use `@agentplat/provider-openai` when the application needs the OpenAI Agents
SDK runner and the provider-specific capabilities implemented by that adapter.
The two adapters are complementary and neither is imported by the
provider-neutral runtime.
