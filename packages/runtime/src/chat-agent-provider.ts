import { AgentPlatError } from '@agentplat/core';
import type { JsonObject, JsonValue } from '@agentplat/core';
import type {
  ChatMessage,
  ChatRole,
  ModelAdapter,
  ModelContentPart,
  ModelGenerationOption,
  ModelGenerationOptions,
  ModelRequest,
  ModelResult,
} from '@agentplat/model';
import type {
  AgentCompletionPayload,
  AgentDefinition,
  AgentProvider,
  AgentRunInput,
  AgentRunResult,
  AgentStreamEvent,
  RuntimeExecutionContext,
} from './index.js';

/** Configuration for the single-generation chat provider. */
export interface ChatAgentProviderOptions {
  defaultModel?: string;
  /** Override how runtime input becomes provider-neutral chat messages. */
  messageMapper?: (
    agent: AgentDefinition,
    input: AgentRunInput
  ) => ChatMessage[];
  /** Reject malformed or undeclared generation options before model I/O. */
  strictGenerationOptions?: boolean;
}

/**
 * Adapts a direct `ModelAdapter` to the higher-level `AgentProvider` contract.
 *
 * This provider performs one model generation and deliberately does not own a
 * tool loop, handoffs or durable memory. Use a full agent provider for those
 * orchestration capabilities.
 */
export class ChatAgentProvider implements AgentProvider {
  constructor(
    private readonly adapter: ModelAdapter,
    private readonly options: ChatAgentProviderOptions = {}
  ) {}

  async run(
    agent: AgentDefinition,
    input: AgentRunInput,
    context: RuntimeExecutionContext
  ): Promise<AgentRunResult> {
    const startedAt = performance.now();
    const result = await this.adapter.generate(
      this.request(agent, input),
      this.executionContext(context)
    );
    return this.toRunResult(
      result,
      input,
      context,
      elapsedMilliseconds(startedAt)
    );
  }

  async *stream(
    agent: AgentDefinition,
    input: AgentRunInput,
    context: RuntimeExecutionContext
  ): AsyncIterable<AgentStreamEvent> {
    if (!this.adapter.stream) {
      throw new AgentPlatError(
        'ADAPTER_ERROR',
        `Model adapter "${this.adapter.id}" does not support streaming`
      );
    }

    const startedAt = performance.now();
    let started = false;
    for await (const event of this.adapter.stream(
      this.request(agent, input),
      this.executionContext(context)
    )) {
      if (!started && event.type !== 'started') {
        started = true;
        yield { type: 'started', runId: context.runId };
      }
      switch (event.type) {
        case 'started':
          if (!started) {
            started = true;
            yield { type: 'started', runId: context.runId };
          }
          break;
        case 'text_delta':
          yield {
            type: 'token',
            runId: context.runId,
            content: event.content,
          };
          break;
        case 'tool_call':
          yield {
            type: 'tool_call',
            runId: context.runId,
            payload: {
              id: event.call.id,
              name: event.call.name,
              arguments: event.call.arguments,
            },
          };
          break;
        case 'completed':
          yield {
            type: 'completed',
            runId: context.runId,
            content: event.result.content,
            payload: this.resultPayload(
              event.result,
              elapsedMilliseconds(startedAt)
            ),
          };
          break;
        case 'failed':
          yield {
            type: 'failed',
            runId: context.runId,
            content: event.errorMessage,
          };
          break;
      }
    }
  }

  private request(agent: AgentDefinition, input: AgentRunInput): ModelRequest {
    const configured = this.modelOptions(agent.config);
    const messages =
      this.options.messageMapper?.(agent, input) ??
      defaultMessages(agent, input);
    for (const message of messages) {
      if (
        Array.isArray(message.content) &&
        message.content.some((part) => part.type === 'image_url') &&
        !this.adapter.capabilities?.vision
      ) {
        throw new AgentPlatError(
          'ADAPTER_ERROR',
          `Model adapter "${this.adapter.id}" does not support image messages`
        );
      }
      if (
        (message.toolCallId !== undefined ||
          (this.options.messageMapper && message.role === 'tool')) &&
        !this.adapter.capabilities?.tools
      ) {
        throw new AgentPlatError(
          'ADAPTER_ERROR',
          `Model adapter "${this.adapter.id}" does not support tool messages`
        );
      }
    }
    return {
      messages,
      model: agent.modelName ?? this.options.defaultModel,
      ...(configured ? { options: configured } : {}),
    };
  }

  private executionContext(context: RuntimeExecutionContext) {
    return {
      tenant: context.tenant,
      requestId: context.runId,
      signal: context.signal,
      credentials: context.credentials,
      metadata: context.metadata,
    };
  }

  private modelOptions(
    config: JsonObject | undefined
  ): ModelGenerationOptions | undefined {
    if (!config) return undefined;
    const options: ModelGenerationOptions = {};
    if (
      typeof config.temperature === 'number' &&
      Number.isFinite(config.temperature)
    ) {
      options.temperature = config.temperature;
    }
    if (
      typeof config.maxOutputTokens === 'number' &&
      Number.isInteger(config.maxOutputTokens) &&
      config.maxOutputTokens > 0
    ) {
      options.maxOutputTokens = config.maxOutputTokens;
    }
    if (config.responseFormat === 'text' || config.responseFormat === 'json') {
      options.responseFormat = config.responseFormat;
    }
    if (
      Array.isArray(config.stop) &&
      config.stop.every((part) => typeof part === 'string')
    ) {
      options.stop = [...config.stop];
    }
    if (isJsonObject(config.metadata)) {
      options.metadata = config.metadata;
    }
    if (this.options.strictGenerationOptions) {
      for (const key of generationOptionKeys) {
        if (!Object.hasOwn(config, key)) continue;
        if (!Object.hasOwn(options, key)) {
          throw new AgentPlatError(
            'VALIDATION_ERROR',
            `Invalid model generation option "${key}"`
          );
        }
        const support = this.adapter.capabilities?.generationOptions;
        const declared =
          key === 'responseFormat'
            ? options.responseFormat !== undefined &&
              support?.responseFormat.includes(options.responseFormat)
            : support?.[key];
        if (!declared) {
          throw new AgentPlatError(
            'ADAPTER_ERROR',
            `Model adapter "${this.adapter.id}" has not declared support for generation option "${key}"`
          );
        }
      }
    }
    return Object.keys(options).length > 0 ? options : undefined;
  }

  private toRunResult(
    result: ModelResult,
    input: AgentRunInput,
    context: RuntimeExecutionContext,
    latencyMs: number
  ): AgentRunResult {
    return {
      runId: context.runId,
      conversationId: input.conversationId,
      status: 'completed',
      output: result.content,
      result: this.resultPayload(result, latencyMs),
      metadata: {
        ...(result.metadata ?? {}),
        provider: 'chat',
        adapter: this.adapter.id,
        latencyMs,
        ...(result.model ? { model: result.model } : {}),
      },
    };
  }

  private resultPayload(
    result: ModelResult,
    latencyMs: number
  ): AgentCompletionPayload {
    const payload: AgentCompletionPayload = {
      finishReason: result.finishReason,
      latencyMs,
    };
    if (result.id) payload.id = result.id;
    if (result.model) payload.model = result.model;
    if (result.usage) payload.usage = compactJson(result.usage);
    if (result.toolCalls) {
      payload.toolCalls = result.toolCalls.map((call) => ({
        id: call.id,
        name: call.name,
        arguments: call.arguments,
      }));
    }
    return payload;
  }
}

function elapsedMilliseconds(startedAt: number): number {
  return Math.max(0, Math.round((performance.now() - startedAt) * 100) / 100);
}

function defaultMessages(
  agent: AgentDefinition,
  input: AgentRunInput,
  mapItem: (item: JsonObject) => ChatMessage = toMessage
): ChatMessage[] {
  const messages: ChatMessage[] = [];
  if (agent.instructions?.trim()) {
    messages.push({ role: 'developer', content: agent.instructions.trim() });
  }
  if (typeof input.input === 'string') {
    messages.push({ role: 'user', content: input.input });
    return messages;
  }
  for (const item of input.input) {
    messages.push(mapItem(item));
  }
  return messages;
}

function toMessage(item: JsonObject): ChatMessage {
  const role = item.role;
  const content = item.content;
  if (isChatRole(role) && typeof content === 'string') {
    return { role, content };
  }
  return { role: 'user', content: JSON.stringify(item) };
}

/**
 * Map portable chat items with text/image parts, names and tool call IDs.
 * Use as `ChatAgentProviderOptions.messageMapper`. Other input items are
 * serialized as user text. Recognized chat roles require valid chat content.
 */
export function mapChatMessages(
  agent: AgentDefinition,
  input: AgentRunInput
): ChatMessage[] {
  return defaultMessages(agent, input, (item) => {
    if (!isChatRole(item.role)) return toMessage(item);
    const { role, content, name, toolCallId, metadata } = item;
    if (
      typeof content !== 'string' &&
      !(Array.isArray(content) && content.every(isContentPart))
    ) {
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        `Invalid content in "${role}" chat message`
      );
    }
    if (
      (role === 'tool' || toolCallId !== undefined) &&
      !(typeof toolCallId === 'string' && toolCallId.trim())
    ) {
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        `Expected a toolCallId in "${role}" chat message`
      );
    }
    return {
      role,
      content,
      ...(typeof name === 'string' ? { name } : {}),
      ...(typeof toolCallId === 'string' ? { toolCallId } : {}),
      ...(isJsonObject(metadata) ? { metadata } : {}),
    };
  });
}

const generationOptionKeys = [
  'temperature',
  'maxOutputTokens',
  'stop',
  'responseFormat',
  'metadata',
] as const satisfies readonly ModelGenerationOption[];

function isChatRole(value: JsonValue | undefined): value is ChatRole {
  return (
    value === 'system' ||
    value === 'developer' ||
    value === 'user' ||
    value === 'assistant' ||
    value === 'tool'
  );
}

function isContentPart(
  value: JsonValue
): value is JsonObject & ModelContentPart {
  if (!isJsonObject(value)) return false;
  if (value.type === 'text') return typeof value.text === 'string';
  return (
    value.type === 'image_url' &&
    typeof value.url === 'string' &&
    (value.detail === undefined ||
      value.detail === 'auto' ||
      value.detail === 'low' ||
      value.detail === 'high')
  );
}

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function compactJson(value: object): JsonObject {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined)
  ) as Record<string, JsonValue>;
}
