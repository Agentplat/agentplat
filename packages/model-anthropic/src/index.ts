import { AgentPlatError } from '@agentplat/core';
import type { JsonObject } from '@agentplat/core';
import {
  parseModelSseJson,
  readModelSse,
  validateModelGenerationOptions,
} from '@agentplat/model';
import type {
  ModelAdapter,
  ModelAdapterCapabilities,
  ModelExecutionContext,
  ModelRequest,
  ModelResult,
  ModelStreamEvent,
  ModelUsage,
} from '@agentplat/model';

export interface AnthropicModelAdapterOptions {
  apiKey?: string;
  apiVersion?: string;
  baseURL?: string;
  defaultModel?: string;
  maxTokens?: number;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
  /** Reject unsupported generation options before issuing a request. */
  strictOptions?: boolean;
}

const generationOptions = {
  temperature: true,
  maxOutputTokens: true,
  stop: true,
  responseFormat: ['text'],
  metadata: false,
} as const;

/** Native Anthropic Messages API adapter with normalized streaming events. */
export class AnthropicModelAdapter implements ModelAdapter {
  readonly id = 'anthropic';
  readonly capabilities: ModelAdapterCapabilities = {
    streaming: true,
    tools: false,
    structuredOutput: false,
    vision: false,
    generationOptions,
  };
  private readonly fetchImplementation: typeof globalThis.fetch;
  private readonly baseURL: string;
  constructor(private readonly options: AnthropicModelAdapterOptions = {}) {
    this.fetchImplementation = options.fetch ?? globalThis.fetch;
    if (!this.fetchImplementation)
      throw new AgentPlatError(
        'ADAPTER_ERROR',
        'A fetch implementation is required by the Anthropic adapter'
      );
    this.baseURL = trimTrailingSlashes(
      options.baseURL ?? 'https://api.anthropic.com/v1'
    );
  }
  async generate(
    request: ModelRequest,
    context: ModelExecutionContext
  ): Promise<ModelResult> {
    const payload = await this.json(
      await this.request(request, context, false)
    );
    return result(payload);
  }
  async *stream(
    request: ModelRequest,
    context: ModelExecutionContext
  ): AsyncIterable<ModelStreamEvent> {
    try {
      const response = await this.request(request, context, true);
      if (!response.body)
        throw new AgentPlatError(
          'ADAPTER_ERROR',
          'Anthropic returned no streaming body'
        );
      yield {
        type: 'started',
        model: request.model ?? this.options.defaultModel,
      };
      let content = '';
      let reportedUsage: JsonObject | undefined;
      let id: string | undefined;
      let model = request.model ?? this.options.defaultModel;
      let stopReason: string | undefined;
      let stopped = false;
      for await (const frame of readModelSse(response.body, context.signal)) {
        const payload = parseModelSseJson(frame, 'Anthropic');
        const type = payload.type;
        if (type === 'message_stop') {
          stopped = true;
          break;
        }
        if (type === 'message_start') {
          const message = object(payload.message);
          id = text(message?.id);
          model = text(message?.model) ?? model;
          stopReason = text(message?.stop_reason);
          reportedUsage = object(message?.usage);
        } else if (type === 'message_delta') {
          stopReason = text(object(payload.delta)?.stop_reason) ?? stopReason;
          // Anthropic usage updates are cumulative.
          reportedUsage = { ...reportedUsage, ...object(payload.usage) };
        }
        const block = object(payload.content_block);
        const chunk =
          type === 'content_block_delta'
            ? text(object(payload.delta)?.text)
            : type === 'content_block_start' && block?.type === 'text'
              ? text(block.text)
              : undefined;
        if (chunk) {
          content += chunk;
          yield { type: 'text_delta', content: chunk };
        }
      }
      if (!stopped) {
        throw new AgentPlatError(
          'ADAPTER_ERROR',
          'Anthropic stream ended before message_stop'
        );
      }
      const usage = usageOf(reportedUsage);
      yield {
        type: 'completed',
        result: {
          id,
          model,
          content,
          ...termination(stopReason),
          ...(usage ? { usage } : {}),
        },
      };
    } catch (error) {
      const message = messageOf(error);
      yield { type: 'failed', errorMessage: message };
      throw error;
    }
  }
  private async request(
    request: ModelRequest,
    context: ModelExecutionContext,
    stream: boolean
  ): Promise<Response> {
    context.signal?.throwIfAborted();
    if (this.options.strictOptions) {
      validateModelGenerationOptions(request.options, generationOptions, 'Anthropic');
    }
    const model = request.model ?? this.options.defaultModel;
    if (!model)
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        'A model is required for Anthropic generation'
      );
    const key =
      context.credentials?.anthropicApiKey ??
      context.credentials?.apiKey ??
      this.options.apiKey;
    if (!key)
      throw new AgentPlatError(
        'UNAUTHORIZED',
        'An Anthropic API key is required',
        { statusCode: 401 }
      );
    const system = request.messages
      .filter((m) => m.role === 'system' || m.role === 'developer')
      .map((m) => content(m.content))
      .join('\n');
    const messages = request.messages
      .filter((m) => m.role !== 'system' && m.role !== 'developer')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: content(m.content),
      }));
    const response = await this.fetchImplementation(
      `${this.baseURL}/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': this.options.apiVersion ?? '2023-06-01',
          ...this.options.headers,
        },
        body: JSON.stringify({
          model,
          max_tokens:
            request.options?.maxOutputTokens ?? this.options.maxTokens ?? 1024,
          ...(request.options?.temperature !== undefined
            ? { temperature: request.options.temperature }
            : {}),
          ...(request.options?.stop !== undefined
            ? { stop_sequences: request.options.stop }
            : {}),
          ...(system ? { system } : {}),
          messages,
          stream,
        }),
        signal: context.signal,
      }
    );
    if (!response.ok)
      throw new AgentPlatError(
        response.status === 401 ? 'UNAUTHORIZED' : 'ADAPTER_ERROR',
        `Anthropic endpoint returned HTTP ${response.status}`,
        {
          statusCode: response.status,
          details: (await response.text()).slice(0, 1000),
        }
      );
    return response;
  }
  private async json(response: Response): Promise<JsonObject> {
    const payload = object(await response.json());
    if (!payload || payload.type === 'error' || payload.error != null) {
      throw new AgentPlatError(
        'ADAPTER_ERROR',
        'Anthropic returned an invalid generation response',
        { details: payload?.error }
      );
    }
    return payload;
  }
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}
export const anthropic = (options: AnthropicModelAdapterOptions = {}) =>
  new AnthropicModelAdapter(options);
function content(value: string | { type: string; text?: string }[]): string {
  return typeof value === 'string'
    ? value
    : value
        .filter((part) => part.type === 'text')
        .map((part) => part.text ?? '')
        .join('');
}
function object(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
function usageOf(value: unknown): ModelUsage | undefined {
  const data = object(value);
  if (!data) return undefined;
  const uncached = tokenCount(data.input_tokens);
  const cached = tokenCount(data.cache_read_input_tokens);
  const creation = tokenCount(data.cache_creation_input_tokens);
  const outputTokens = tokenCount(data.output_tokens);
  const inputTokens = uncached === undefined
    ? undefined : uncached + (cached ?? 0) + (creation ?? 0);
  if ([inputTokens, outputTokens, cached, creation].every((count) => count === undefined))
    return undefined;
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(cached === undefined ? {} : { cachedInputTokens: cached }),
    ...(creation === undefined ? {} : { cacheCreationInputTokens: creation }),
    totalTokens: (inputTokens ?? 0) + (outputTokens ?? 0),
  };
}

function tokenCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function result(payload: JsonObject): ModelResult {
  const blocks = Array.isArray(payload.content) ? payload.content : [];
  const content = blocks
    .map(object)
    .filter(Boolean)
    .filter((block) => block?.type === 'text')
    .map((block) => text(block?.text) ?? '')
    .join('');
  const usage = usageOf(payload.usage);
  return {
    id: text(payload.id),
    model: text(payload.model),
    content,
    ...termination(text(payload.stop_reason)),
    ...(usage ? { usage } : {}),
  };
}
function termination(
  reason: string | undefined
): Pick<ModelResult, 'finishReason' | 'metadata'> {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return { finishReason: 'stop' };
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return { finishReason: 'length' };
    case 'tool_use':
      return { finishReason: 'tool_calls' };
    case 'refusal':
      return { finishReason: 'content_filter' };
    default:
      return {
        finishReason: 'unknown',
        ...(reason ? { metadata: { providerFinishReason: reason } } : {}),
      };
  }
}
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
