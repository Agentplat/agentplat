import { pathToFileURL } from 'node:url';

import { AgentPlatError } from '@agentplat/core';
import { createMockRuntime } from '@agentplat/runtime-mock';

// This example maps an ephemeral request to the existing runtime contract.
export function createDirectMockAgent(
  runtime,
  {
    tenant = { tenantId: 'local' },
    credentials,
    clock = () => new Date(),
    idGenerator = () => globalThis.crypto.randomUUID(),
  } = {},
) {
  if (!tenant.tenantId?.trim()) {
    throw new AgentPlatError('VALIDATION_ERROR', 'tenant.tenantId is required');
  }
  const executionCredentials = credentials ? { ...credentials } : undefined;

  function execution(request) {
    const {
      instructions,
      input,
      description,
      modelName,
      config,
      metadata,
      signal,
    } = request;
    if (typeof instructions !== 'string' || !instructions.trim()) {
      throw new AgentPlatError('VALIDATION_ERROR', 'instructions is required');
    }
    if (
      typeof input !== 'string' &&
      (!Array.isArray(input) || input.length === 0)
    ) {
      throw new AgentPlatError('VALIDATION_ERROR', 'input is required');
    }
    const now = clock().toISOString();
    const agentId = request.agentId ?? idGenerator();
    const runId = request.runId ?? idGenerator();
    return [
      {
        id: agentId,
        tenantId: tenant.tenantId,
        name: request.name?.trim() || 'AgentPlat quick agent',
        instructions: instructions.trim(),
        description,
        platform: 'mock',
        modelName,
        config,
        metadata,
        createdAt: now,
        updatedAt: now,
      },
      { input, mode: 'invoke', metadata },
      {
        tenant,
        runId,
        agentId,
        signal,
        credentials: executionCredentials,
        policies: {
          mode: 'quick_run',
          tools: 'denied',
          externalWrites: 'denied',
        },
        metadata,
      },
    ];
  }

  return {
    async quickRun(request) {
      return runtime.run(...execution(request));
    },
    stream(request) {
      return runtime.stream(...execution(request));
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const runtime = createMockRuntime({
    responses: ['Hello from the deterministic AgentPlat quick run.'],
  });
  const result = await createDirectMockAgent(runtime).quickRun({
    instructions: 'Reply with a concise greeting.',
    input: 'Hello',
  });
  if (result.status !== 'completed') {
    throw new Error(result.errorMessage ?? 'The greeting run did not complete');
  }
  console.log(result.output);
}
