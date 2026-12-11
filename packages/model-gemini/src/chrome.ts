import type {
  ChatMessage,
  ModelAdapter,
  ModelAdapterCapabilities,
  ModelExecutionContext,
  ModelRequest,
  ModelResult,
  ModelStreamEvent,
} from '@agentplat/model';

const modelId = 'gemini-nano';

type NativeMessage = { role: 'system' | 'user' | 'assistant'; content: string };
type NativeSession = {
  promptStreaming(
    input: string,
    options: { signal?: AbortSignal },
  ): ReadableStream<string>;
  destroy(): void;
};

/** Chrome's current on-device model availability for English text. */
export type ChromeGeminiNanoAvailability =
  'unavailable' | 'downloadable' | 'downloading' | 'available';

type TextLanguage = { type: 'text'; languages: ['en'] };
type NativeAvailabilityOptions = {
  expectedInputs: [TextLanguage];
  expectedOutputs: [TextLanguage];
};

type NativeLanguageModel = {
  availability(
    options: NativeAvailabilityOptions,
  ): Promise<ChromeGeminiNanoAvailability>;
  create(
    options: NativeAvailabilityOptions & {
      initialPrompts?: NativeMessage[];
      signal?: AbortSignal;
      monitor?: (monitor: EventTarget) => void;
    },
  ): Promise<NativeSession>;
};

const textOptions: NativeAvailabilityOptions = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

function browserModel(): NativeLanguageModel | undefined {
  return (
    globalThis as typeof globalThis & { LanguageModel?: NativeLanguageModel }
  ).LanguageModel;
}

function requireBrowserModel(): NativeLanguageModel {
  const model = browserModel();
  if (!model)
    throw new Error(
      'The Chrome Prompt API is unavailable in this environment.',
    );
  return model;
}

/** Options for downloading and initializing the browser-managed model. */
export interface ChromeGeminiNanoPrepareOptions {
  /** Download progress as a fraction from 0 to 1, when reported by Chrome. */
  onDownloadProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/**
 * AgentPlat text model adapter for Chrome's on-device Prompt API.
 * Each request opens a session from the supplied history and destroys it after use.
 */
export class ChromeGeminiNanoModelAdapter implements ModelAdapter {
  readonly id = modelId;
  readonly capabilities: ModelAdapterCapabilities = {
    streaming: true,
    tools: false,
    structuredOutput: false,
    vision: false,
  };

  /** Detect support without creating a session. */
  async availability(): Promise<ChromeGeminiNanoAvailability> {
    return (await browserModel()?.availability(textOptions)) ?? 'unavailable';
  }

  /**
   * Ensure the model is ready. Call directly from a user gesture so Chrome can
   * start the download when necessary.
   */
  async prepare(options: ChromeGeminiNanoPrepareOptions = {}): Promise<void> {
    options.signal?.throwIfAborted();
    const { onDownloadProgress, signal } = options;
    const session = await requireBrowserModel().create({
      ...textOptions,
      signal,
      monitor: onDownloadProgress
        ? (monitor) => {
            monitor.addEventListener('downloadprogress', (event) => {
              onDownloadProgress((event as ProgressEvent).loaded);
            });
          }
        : undefined,
    });
    session.destroy();
    signal?.throwIfAborted();
  }

  /** Collect the same provider-neutral events exposed by streaming. */
  async generate(
    request: ModelRequest,
    context: ModelExecutionContext,
  ): Promise<ModelResult> {
    for await (const event of this.stream(request, context)) {
      if (event.type === 'completed') return event.result;
    }
    throw new Error('Gemini Nano ended without a result.');
  }

  /** Stream plain-text deltas from Chrome and emit an AgentPlat completion. */
  async *stream(
    request: ModelRequest,
    { signal }: ModelExecutionContext,
  ): AsyncGenerator<ModelStreamEvent> {
    let content = '';
    try {
      signal?.throwIfAborted();
      const { input, history } = requestMessages(request);
      const session = await requireBrowserModel().create({
        ...textOptions,
        initialPrompts: history,
        signal,
      });
      try {
        signal?.throwIfAborted();
        yield { type: 'started', model: modelId };
        signal?.throwIfAborted();
        const reader = session.promptStreaming(input, { signal }).getReader();
        let done = false;
        try {
          while (!done) {
            const chunk = await reader.read();
            signal?.throwIfAborted();
            done = chunk.done;
            if (!chunk.done && chunk.value) {
              content += chunk.value;
              yield { type: 'text_delta', content: chunk.value };
            }
          }
        } finally {
          if (!done) await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      } finally {
        session.destroy();
      }
    } catch (error) {
      yield {
        type: 'failed',
        errorMessage: error instanceof Error ? error.message : String(error),
      };
      throw error;
    }
    yield {
      type: 'completed',
      result: { model: modelId, content, finishReason: 'unknown' },
    };
  }
}

function requestMessages({ messages, model, tools, options }: ModelRequest) {
  if (model !== undefined && model !== modelId) {
    throw new Error(
      'The Chrome Prompt API only exposes the browser-managed gemini-nano model.',
    );
  }
  if (
    tools?.length ||
    options?.temperature !== undefined ||
    options?.maxOutputTokens !== undefined ||
    options?.stop?.length ||
    options?.responseFormat === 'json'
  ) {
    throw new Error(
      'The Chrome Gemini Nano adapter supports plain-text generation with browser defaults.',
    );
  }

  const last = messages.at(-1);
  if (last?.role !== 'user') {
    throw new Error('A Gemini Nano request must end with a user message.');
  }

  const history = messages.slice(0, -1).map((message, index): NativeMessage => {
    if (message.role === 'user' || message.role === 'assistant') {
      return { role: message.role, content: messageText(message) };
    }
    if (
      index === 0 &&
      (message.role === 'system' || message.role === 'developer')
    ) {
      return { role: 'system', content: messageText(message) };
    }
    throw new Error(
      'Gemini Nano accepts one leading instruction and user or assistant text messages.',
    );
  });
  return { history, input: messageText(last) };
}

function messageText(message: ChatMessage): string {
  if (typeof message.content === 'string') return message.content;
  return message.content
    .map((part) => {
      if (part.type !== 'text')
        throw new Error('The Chrome Gemini Nano adapter only supports text.');
      return part.text;
    })
    .join('');
}
