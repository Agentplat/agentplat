import { AgentPlatError } from '@agentplat/core';
import type { ModelGenerationOptions } from './index.js';

/** Generation options an adapter can represent for a selected configuration. */
export interface ModelGenerationOptionSupport {
  readonly temperature: boolean;
  readonly maxOutputTokens: boolean;
  readonly stop: boolean;
  readonly responseFormat: readonly NonNullable<
    ModelGenerationOptions['responseFormat']
  >[];
  readonly metadata: boolean;
}

/** Reject configured options outside the adapter's declared support. */
export function validateModelGenerationOptions(
  options: ModelGenerationOptions | undefined,
  support: ModelGenerationOptionSupport,
  adapter: string
): void {
  if (!options) return;
  const unsupported = (
    ['temperature', 'maxOutputTokens', 'stop', 'metadata'] as const
  ).filter((key) => options[key] !== undefined && !support[key]);
  const labels: string[] = [...unsupported];
  if (
    options.responseFormat !== undefined &&
    !support.responseFormat.includes(options.responseFormat)
  ) {
    labels.push(`responseFormat=${options.responseFormat}`);
  }
  if (labels.length) {
    throw new AgentPlatError(
      'VALIDATION_ERROR',
      `${adapter} does not support the requested generation options: ${labels.join(', ')}`
    );
  }
}
