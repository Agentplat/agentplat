import { pathToFileURL } from 'node:url';

const providers = [
  ['openai', 'OPENAI', true, false],
  ['gemini', 'GEMINI', true, false],
  ['ollama', 'OLLAMA', false, false],
  ['openrouter', 'OPENROUTER', true, false],
  ['groq', 'GROQ', true, false],
  ['mistral', 'MISTRAL', true, false],
  ['azure', 'AZURE_OPENAI', true, true],
  ['bedrock', 'BEDROCK', true, true],
];

/** Validate the complete selected cohort before making any model calls. */
export function planProviderSmoke(env, selected = providers.map(([id]) => id)) {
  if (selected.length === 0 || new Set(selected).size !== selected.length)
    throw new Error('Select at least one provider without duplicates');
  return selected.map((provider) => {
    // A custom endpoint must be requested explicitly, never by the default run.
    const preset =
      provider === 'compatible'
        ? ['compatible', 'COMPATIBLE', false, true]
        : providers.find(([id]) => id === provider);
    if (!preset) throw new Error(`Unknown provider: ${provider}`);
    const [, prefix, needsKey, needsURL] = preset;
    const model = env[`${prefix}_MODEL`]?.trim();
    const apiKey = env[`${prefix}_API_KEY`]?.trim();
    const baseURL = env[`${prefix}_BASE_URL`]?.trim();
    const missing = [
      ...(!model ? [`${prefix}_MODEL`] : []),
      ...(needsKey && !apiKey ? [`${prefix}_API_KEY`] : []),
      ...(needsURL && !baseURL ? [`${prefix}_BASE_URL`] : []),
    ];
    return { provider, model, apiKey, baseURL, missing };
  });
}

const probes = {
  async tools(generate) {
    const result = await generate({
      messages: [
        {
          role: 'user',
          content: 'Call the record_color tool with the color green.',
        },
      ],
      tools: [
        {
          name: 'record_color',
          description: 'Record a color',
          inputSchema: {
            type: 'object',
            properties: { color: { type: 'string' } },
            required: ['color'],
          },
        },
      ],
    });
    return (
      result.finishReason === 'tool_calls' &&
      result.toolCalls?.some(
        (call) =>
          call.id &&
          call.name === 'record_color' &&
          call.arguments.color === 'green'
      )
    );
  },
  async json(generate) {
    const result = await generate({
      messages: [
        {
          role: 'user',
          content:
            'Return a JSON object with the string "green" in the key "color".',
        },
      ],
      options: { responseFormat: 'json' },
    });
    return JSON.parse(result.content)?.color === 'green';
  },
  async vision(generate) {
    // Use two solid-color images so a fixed answer cannot pass the probe.
    const images = {
      red: 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR4nO3NsQ0AAAzCMP5/un0CNkuZ41wybXsHAAAAAAAAAAAAxR4yw/wuPL6QkAAAAABJRU5ErkJggg==',
      blue: 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAJklEQVR4nO3NsQkAAAjAsP7/tF7hIASyp5pjAoFAIBAIBAKB4EmwOkv8Lm7+zY4AAAAASUVORK5CYII=',
    };
    for (const [color, image] of Object.entries(images)) {
      const result = await generate({
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Is the image red or blue? Reply only with the color.',
              },
              { type: 'image_url', url: `data:image/png;base64,${image}` },
            ],
          },
        ],
      });
      if (result.content.trim().toLowerCase() !== color) return false;
    }
    return true;
  },
};

function validateCapabilities(capabilities) {
  if (
    new Set(capabilities).size !== capabilities.length ||
    capabilities.some((name) => !Object.hasOwn(probes, name))
  ) {
    throw new Error(
      'Choose capabilities from tools,json,vision without duplicates'
    );
  }
}

function context() {
  return {
    tenant: { tenantId: 'provider-smoke' },
    signal: AbortSignal.timeout(60_000),
  };
}

async function checkText(adapter, generate) {
  const request = { messages: [{ role: 'user', content: 'Reply with OK.' }] };
  if (!(await generate(request)).content?.trim()) return false;
  let completed = false;
  for await (const event of adapter.stream(request, context())) {
    if (event.type === 'failed') return false;
    if (event.type === 'completed') {
      if (completed || !event.result.content?.trim()) return false;
      completed = true;
    }
  }
  return completed;
}

async function check(operation) {
  try {
    return (await operation()) ? 'passed' : 'failed';
  } catch {
    // Provider errors can contain credentials or response content. Do not log them.
    return 'failed';
  }
}

/** Exercise text and streaming, plus any explicitly selected live probes. */
export async function runProviderSmoke(plan, createAdapter, capabilities = []) {
  validateCapabilities(capabilities);
  if (plan.some(({ missing }) => missing.length > 0))
    throw new Error(
      'Configure every selected provider before running live smoke tests'
    );
  const results = [];
  for (const { provider, model, apiKey, baseURL } of plan) {
    let adapter;
    const generate = (request) => adapter.generate(request, context());
    const textAndStream = await check(async () => {
      adapter = createAdapter({
        provider,
        defaultModel: model,
        apiKey,
        baseURL,
      });
      return checkText(adapter, generate);
    });
    const outcomes = {};
    for (const name of capabilities) {
      outcomes[name] = adapter
        ? await check(() => probes[name](generate))
        : 'unknown';
    }
    results.push({
      provider,
      status:
        textAndStream === 'passed' &&
        Object.values(outcomes).every((status) => status === 'passed')
          ? 'passed'
          : 'failed',
      ...(capabilities.length ? { textAndStream, probes: outcomes } : {}),
    });
  }
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  if (
    args.some(
      (arg) =>
        arg !== '--live' &&
        !arg.startsWith('--providers=') &&
        !arg.startsWith('--capabilities=')
    )
  )
    throw new Error(
      'Usage: node scripts/smoke-model-providers.mjs [--providers=groq,mistral,azure,bedrock] [--capabilities=tools,json,vision] [--live]'
    );
  const selected = args
    .find((arg) => arg.startsWith('--providers='))
    ?.slice('--providers='.length)
    .split(',');
  const capabilities =
    args
      .find((arg) => arg.startsWith('--capabilities='))
      ?.slice('--capabilities='.length)
      .split(',') ?? [];
  validateCapabilities(capabilities);
  const plan = planProviderSmoke(process.env, selected);
  for (const { provider, missing } of plan)
    console.log(
      `${provider}: ${missing.length ? `missing ${missing.join(', ')}` : 'configured'}`
    );
  if (!args.includes('--live')) {
    console.log('Preflight only. Add --live to run the selected probes.');
    return;
  }
  if (plan.some(({ missing }) => missing.length > 0))
    throw new Error(
      'Configure every selected provider before running live smoke tests'
    );
  const { chatModel } = await import('@agentplat/model-openai-compatible');
  const date = new Date().toISOString().slice(0, 10);
  const results = await runProviderSmoke(plan, chatModel, capabilities);
  for (const [
    index,
    { provider, status, textAndStream, probes },
  ] of results.entries()) {
    if (!capabilities.length && provider !== 'compatible') {
      console.log(`${provider}: ${status}`);
      continue;
    }
    console.log(
      JSON.stringify({
        adapter: 'openai-compatible',
        protocol: 'Chat Completions',
        provider,
        model: plan[index].model,
        date,
        textAndStream: textAndStream ?? status,
        probes: probes ?? {},
      })
    );
  }
  if (results.some(({ status }) => status !== 'passed')) process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
