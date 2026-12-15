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
  ModelFinishReason,
  ModelRequest,
  ModelResult,
  ModelStreamEvent,
  ModelUsage,
} from '@agentplat/model';
export interface GeminiModelAdapterOptions {
  apiKey?: string;
  baseURL?: string;
  defaultModel?: string;
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
  /** Reject unsupported generation options before issuing a request. */
  strictOptions?: boolean;
}
const generationOptions = {
  temperature: false,
  maxOutputTokens: true,
  stop: false,
  responseFormat: ['text', 'json'],
  metadata: false,
} as const;

/** Native Gemini GenerateContent adapter; no Google SDK dependency is required. */
export class GeminiModelAdapter implements ModelAdapter {
  readonly id = 'gemini';
  readonly capabilities: ModelAdapterCapabilities = {
    streaming: true,
    tools: false,
    structuredOutput: true,
    vision: false,
    generationOptions,
  };
  private readonly fetchImplementation: typeof globalThis.fetch;
  private readonly baseURL: string;
  constructor(private readonly options: GeminiModelAdapterOptions = {}) {
    this.fetchImplementation = options.fetch ?? globalThis.fetch;
    if (!this.fetchImplementation)
      throw new AgentPlatError(
        'ADAPTER_ERROR',
        'A fetch implementation is required by the Gemini adapter'
      );
    this.baseURL = trimTrailingSlashes(
      options.baseURL ?? 'https://generativelanguage.googleapis.com/v1beta'
    );
  }
  async generate(
    request: ModelRequest,
    context: ModelExecutionContext
  ): Promise<ModelResult> {
    const payload = await this.json(
      await this.request(request, context, false)
    );
    const usage = parseUsage(object(payload.usageMetadata));
    return {
      model: request.model ?? this.options.defaultModel,
      content: content(payload),
      finishReason: readFinishReason(payload) ?? 'unknown',
      ...(usage ? { usage } : {}),
    };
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
          'Gemini returned no streaming body'
        );
      yield {
        type: 'started',
        model: request.model ?? this.options.defaultModel,
      };
      let output = '';
      let finishReason: ModelFinishReason = 'unknown';
      let reportedUsage: JsonObject | undefined;
      for await (const data of sse(response.body, context.signal)) {
        finishReason = readFinishReason(data) ?? finishReason;
        const usage = object(data.usageMetadata);
        if (usage) reportedUsage = { ...reportedUsage, ...usage };
        const chunk = content(data);
        if (chunk) {
          output += chunk;
          yield { type: 'text_delta', content: chunk };
        }
      }
      const usage = parseUsage(reportedUsage);
      yield {
        type: 'completed',
        result: {
          model: request.model ?? this.options.defaultModel,
          content: output,
          finishReason,
          ...(usage ? { usage } : {}),
        },
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      yield { type: 'failed', errorMessage };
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
      validateModelGenerationOptions(
        request.options,
        generationOptions,
        'Gemini'
      );
    }
    const model = request.model ?? this.options.defaultModel;
    if (!model)
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        'A model is required for Gemini generation'
      );
    const key =
      context.credentials?.geminiApiKey ??
      context.credentials?.apiKey ??
      this.options.apiKey;
    if (!key)
      throw new AgentPlatError('UNAUTHORIZED', 'A Gemini API key is required', {
        statusCode: 401,
      });
    const system = request.messages
      .filter((m) => m.role === 'system' || m.role === 'developer')
      .map((m) => plain(m.content))
      .join('\n');
    const contents = request.messages
      .filter((m) => m.role !== 'system' && m.role !== 'developer')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: plain(m.content) }],
      }));
    const endpoint = `${this.baseURL}/models/${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`;
    const { maxOutputTokens, responseFormat } = request.options ?? {};
    const generationConfig = {
      ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
      ...(responseFormat === 'json'
        ? { responseMimeType: 'application/json' }
        : {}),
    };
    const response = await this.fetchImplementation(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': key,
        ...this.options.headers,
      },
      body: JSON.stringify({
        contents,
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
      }),
      signal: context.signal,
    });
    if (!response.ok)
      throw new AgentPlatError(
        response.status === 401 ? 'UNAUTHORIZED' : 'ADAPTER_ERROR',
        `Gemini endpoint returned HTTP ${response.status}`,
        {
          statusCode: response.status,
          details: (await response.text()).slice(0, 1000),
        }
      );
    return response;
  }
  private async json(response: Response): Promise<JsonObject> {
    const payload = object(await response.json());
    if (!payload || payload.error != null) {
      throw new AgentPlatError(
        'ADAPTER_ERROR',
        'Gemini returned an invalid generation response',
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
export const gemini = (options: GeminiModelAdapterOptions = {}) =>
  new GeminiModelAdapter(options);
function object(value: unknown): JsonObject | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}
function plain(value: string | { type: string; text?: string }[]): string {
  return typeof value === 'string'
    ? value
    : value
        .filter((p) => p.type === 'text')
        .map((p) => p.text ?? '')
        .join('');
}
function firstCandidate(payload: JsonObject): JsonObject | undefined {
  const candidates = payload.candidates;
  return Array.isArray(candidates) ? object(candidates[0]) : undefined;
}
function content(payload: JsonObject): string {
  const value = object(firstCandidate(payload)?.content);
  const parts = value?.parts;
  return Array.isArray(parts)
    ? parts
        .map(object)
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
    : '';
}
function readFinishReason(payload: JsonObject): ModelFinishReason | undefined {
  const candidate = firstCandidate(payload);
  if (!candidate) {
    const blockReason = object(payload.promptFeedback)?.blockReason;
    return typeof blockReason === 'string' &&
      blockReason.length > 0 &&
      blockReason !== 'BLOCK_REASON_UNSPECIFIED'
      ? 'content_filter'
      : undefined;
  }
  switch (candidate.finishReason) {
    case 'STOP':
      return 'stop';
    case 'MAX_TOKENS':
    case 'CONTINUATION':
      return 'length';
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
    case 'IMAGE_SAFETY':
    case 'IMAGE_PROHIBITED_CONTENT':
    case 'IMAGE_RECITATION':
    case 'ESCALATION':
      return 'content_filter';
    case 'MALFORMED_FUNCTION_CALL':
    case 'UNEXPECTED_TOOL_CALL':
    case 'TOO_MANY_TOOL_CALLS':
    case 'MISSING_THOUGHT_SIGNATURE':
    case 'MALFORMED_RESPONSE':
      return 'error';
    case undefined:
    case null:
    case '':
    case 'FINISH_REASON_UNSPECIFIED':
      return undefined;
    default:
      return 'unknown';
  }
}
function parseUsage(usage: JsonObject | undefined): ModelUsage | undefined {
  const inputTokens = usage?.promptTokenCount;
  const outputTokens = usage?.candidatesTokenCount;
  const cached = usage?.cachedContentTokenCount;
  if (typeof inputTokens !== 'number' && typeof outputTokens !== 'number') {
    return undefined;
  }
  return {
    ...(typeof inputTokens === 'number' ? { inputTokens } : {}),
    ...(typeof outputTokens === 'number' ? { outputTokens } : {}),
    ...(typeof cached === 'number' &&
    Number.isSafeInteger(cached) &&
    cached >= 0
      ? { cachedInputTokens: cached }
      : {}),
    totalTokens:
      (typeof inputTokens === 'number' ? inputTokens : 0) +
      (typeof outputTokens === 'number' ? outputTokens : 0),
  };
}
async function* sse(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncIterable<JsonObject> {
  let terminated = false;
  for await (const frame of readModelSse(body, signal)) {
    const payload = parseModelSseJson(frame, 'Gemini');
    const candidates = payload.candidates;
    const candidate = Array.isArray(candidates)
      ? object(candidates[0])
      : undefined;
    const reason = candidate?.finishReason;
    const block = object(payload.promptFeedback)?.blockReason;
    terminated ||=
      (typeof reason === 'string' &&
        reason !== '' &&
        reason !== 'FINISH_REASON_UNSPECIFIED') ||
      (typeof block === 'string' &&
        block !== '' &&
        block !== 'BLOCK_REASON_UNSPECIFIED');
    yield payload;
  }
  if (!terminated) {
    throw new AgentPlatError(
      'ADAPTER_ERROR',
      'Gemini stream ended before a finish or block reason'
    );
  }
}
