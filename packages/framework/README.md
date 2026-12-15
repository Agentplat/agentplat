# @agentplat/framework

AgentPlat is an open-source TypeScript framework for persistent human-agent
collaboration, with shared artifacts, human approvals and controlled execution
on your infrastructure. This package provides high-level composition over the
replaceable runtime and Room contracts.

Start with [persistent collaboration](https://github.com/Agentplat/agentplat/blob/1febc7bead9d17e04da9778b894faf8bcf614600/docs/getting-started/persistent-collaboration.md),
[when to use AgentPlat](https://github.com/Agentplat/agentplat/blob/1febc7bead9d17e04da9778b894faf8bcf614600/docs/when-to-use-agentplat.md) and
[component maturity](https://github.com/Agentplat/agentplat/blob/1febc7bead9d17e04da9778b894faf8bcf614600/docs/component-maturity.md).

## Install the stable release

```sh
npm install --save-exact @agentplat/framework@latest
```

Use the same exact version for the AgentPlat packages in your application.
See the [release channels](https://github.com/Agentplat/agentplat/blob/435d96678a5c37ace34f900b79517af20c285877/docs/release-channels.md)
for version selection.

For the shortest path, send one prompt and receive plain text:

```ts
import { AgentPlat } from "@agentplat/framework";

const answer = await AgentPlat.ask({
  provider: "openai",
  apiKey: process.env.OPENAI_API_KEY,
  model: "gpt-4.1-mini",
  prompt: "Draft a friendly release note.",
});
```

Change `provider` to `gemini`, `ollama` or `openrouter`, or use `compatible`
with an explicit `baseURL`. `ask` is ephemeral and returns only text; use
`quickRun` when you need usage, finish reason, normalized events or a custom
`ModelAdapter`.

When that prompt becomes a reusable agent, configure it once and progressively
use the same object for a normal run, streaming, or a multi-agent session:

```ts
const researcher = AgentPlat.configure({
  provider: "openai",
  apiKey: process.env.OPENAI_API_KEY,
  model: "gpt-4.1-mini",
  instructions: "Research carefully and cite uncertainty.",
  tenantId: "acme",
});

const answer = await researcher.ask("Compare two options.");
for await (const event of researcher.stream("Give a live update.")) {
  // normalized AgentStreamEvent
}

const discussion = researcher.createSession({
  speakers: [analyst, reviewer], // speakers use platform: 'chat'
  maxRounds: 3,
});
```

```ts
import { AgentPlat } from "@agentplat/framework";
import { openAICompatible } from "@agentplat/model-openai-compatible";

const result = await AgentPlat.quickRun({
  adapter: openAICompatible({
    apiKey: process.env.OPENAI_API_KEY,
    defaultModel: process.env.OPENAI_MODEL,
  }),
  instructions: "Be concise.",
  input: "Draft a launch message.",
});
```

`quickRun` is intentionally ephemeral: it does not create a Room, durable
events or approvals. Pass a Room repository in `rooms` to `createAgentplat`
when building a governed Agent Room platform.

For ephemeral debates and simulations, a configured facade can create a typed,
bounded multi-agent session over the same runtime:

```ts
const session = agentplat.createSession({
  speakers: [buyer, seller],
  maxRounds: 4,
  stopMarkers: ["DEAL AGREED"],
});

for await (const event of session.stream({ input: scenario, signal })) {
  // MultiAgentSessionEvent is re-exported by this package.
}
```

For applications with mock and live backends in one process, pass a `platforms`
map containing explicit adapters/providers. The framework validates registered
speaker platforms without importing optional model SDKs.

Use `chatOptions` with an adapter to configure portable message mapping or
strict generation option validation. Set `strictProviderRegistration: true`
when composing a facade that must reject collisions with an injected runtime's
registry. The injected runtime must implement `hasProvider` for strict
registration. Use `replacePlatform` to update an existing registration.

## Run directly with a deterministic adapter

The [minimal runtime example](https://github.com/Agentplat/agentplat/blob/main/examples/minimal-runtime.mjs) uses
`createMockRuntime` from `@agentplat/runtime-mock` and validation errors from
`@agentplat/core`. It supplies the agent and execution context explicitly and
prints the same greeting as the [facade quick run](https://github.com/Agentplat/agentplat/blob/main/examples/quick-run.mjs).
It runs locally without credentials, model calls, or a database. The
[equivalence tests](https://github.com/Agentplat/agentplat/blob/main/tests/minimal-runtime-example.test.mjs) compare
provider arguments and results with a fixed clock and IDs. They also cover
tenant and credential scoping, validation, provider failures, stream events,
and cancellation with the deterministic mock adapter.

From the repository root, install the workspace dependencies and run the
examples and measurement with Node.js 24, npm, and Corepack:

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm --workspace-concurrency=2 --filter @agentplat/framework... --filter @agentplat/runtime-mock... build
node examples/minimal-runtime.mjs
node scripts/measure-framework-footprint.mjs
```

The measurement packs the built workspace packages and runs each example
against its own offline npm installation. Each scenario uses five fresh
consumer directories and npm caches, with fresh Node processes for import
timing. It reports median and range, compressed tarball bytes, logical file
bytes under `node_modules`, and the bytes and count of files loaded during
import. Installation timing starts after packing. Import timing excludes
Node startup and execution of the greeting. Filesystem caches and machine
load can affect both timings.

Pass the path to an existing esbuild executable to measure bundles as well.
The script minifies each installed example as ESM targeting Node.js 22, runs the
bundle to check the greeting, and reports raw bytes and gzip level 9 bytes.

```sh
node scripts/measure-framework-footprint.mjs --esbuild /path/to/esbuild
```

One local run on macOS arm64 with Node.js 24.20.0, npm 11.19.0, pnpm 11.25.0,
and esbuild 0.28.2 produced the following results.

| Metric | Facade quick run | Minimal runtime |
| --- | ---: | ---: |
| Distinct runtime packages | 20 | 6 |
| Packages loaded at import | 14 | 3 |
| Install median (range), ms | 660.04 (643.31–721.29) | 229.07 (228.17–232.91) |
| Cold import median (range), ms | 40.80 (38.88–42.03) | 3.34 (3.25–7.82) |
| Compressed tarball bytes | 3,072,913 | 175,232 |
| Installed file bytes | 17,532,791 | 832,131 |
| Imported module bytes | 2,180,246 | 91,635 |
| Example source bytes | 434 | 2,636 |
| Minified bundle bytes | 94,992 | 6,088 |
| Gzipped bundle bytes | 25,313 | 2,310 |

The facade itself declares eight direct runtime dependencies. Its runtime
closure contains 19 packages including the facade. The quick run adds the
mock adapter, bringing the example to 20. The script checks the greeting
in both installations and checks that the minimal runtime dependency graph
and import trace are free of Agent Rooms, Collective Runtime, and Agent Mesh packages.

## Capability-routed collectives

Use `createCollective` when agents should receive different work based on
capabilities, dependencies and policy instead of speaking in a fixed turn
order. It inherits this facade's runtime, tenant and execution-only
credentials.

```ts
const collective = agentplat.createCollective({
  collectiveId: "release-team",
  objective: {
    objectiveId: "release-brief",
    summary: "Research and write the release brief.",
  },
  plan: {
    workItems: [
      {
        workItemId: "research",
        summary: "Collect verified release facts.",
        requiredCapabilityKeys: ["research"],
      },
      {
        workItemId: "write",
        summary: "Write the brief from the research result.",
        requiredCapabilityKeys: ["writing"],
        dependsOn: ["research"],
      },
    ],
  },
});

collective.register({ agent: researcher, capabilityKeys: ["research"] });
collective.register({ agent: writer, capabilityKeys: ["writing"] });
const execution = await collective.run();
```

The `@agentplat/collective-runtime` types, state store and direct factory are
re-exported for applications that need custom composition or recovery.

## Browser boundary

Import `@agentplat/framework/browser` from a Next.js Client Component. It only
exports session reducer/controller and SSE client utilities; it does not load
Room services, PostgreSQL adapters, model credentials or server composition.

```ts
import { createSessionStreamController } from "@agentplat/framework/browser";
```

Use the package root (`@agentplat/framework`) only in server code or shared
code that does not enter a Client Component graph. `@agentplat/rooms`,
`@agentplat/rooms-postgres` and `@agentplat/rooms-api` are server-side
entrypoints and must never be imported by browser bundles.

## Room Planner (opt-in)

`createAgentRoomPlanner` composes opt-in persistent Room objectives, specialist delegation,
shared budgets and outcome review. `createRuntimeRoomPlannerReasoner` supplies a model
adapter; execution authority remains in the injected Room/workflow boundaries. See the
[Planner integration and evidence limits](https://github.com/Agentplat/agentplat/blob/1febc7bead9d17e04da9778b894faf8bcf614600/docs/planner/README.md).
