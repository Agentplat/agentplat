import { AgentPlatError, type JsonObject } from '@agentplat/core';

/** A complete event from a model provider's Server-Sent Events response. */
export interface ModelSseFrame {
  readonly data: string;
  readonly event?: string;
}

/**
 * Read complete SSE frames from a provider response. Reject truncated frames
 * at EOF and stop reading when the consumer returns or its signal aborts.
 * The caller validates the provider's protocol-specific terminal event.
 */
export async function* readModelSse(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncIterable<ModelSseFrame> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let data: string[] = [];
  let event: string | undefined;
  let done = false;
  const cancel = () => {
    void reader.cancel(signal?.reason).catch(() => {});
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    while (!done) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      signal?.throwIfAborted();
      done = chunk.done;
      buffer += done
        ? decoder.decode()
        : decoder.decode(chunk.value, { stream: true });

      const newline = /\r\n|[\r\n]/g;
      let offset = 0;
      for (const match of buffer.matchAll(newline)) {
        const end = match.index + match[0].length;
        if (!done && match[0] === '\r' && end === buffer.length) break;
        const line = buffer.slice(offset, match.index);
        offset = end;
        if (!line) {
          if (data.length) {
            signal?.throwIfAborted();
            yield { data: data.join('\n'), event };
          }
          data = [];
          event = undefined;
          continue;
        }
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'data') data.push(value);
        if (field === 'event') event = value;
      }
      buffer = buffer.slice(offset);
    }
    if (data.length || event !== undefined || buffer.length) {
      throw new AgentPlatError(
        'ADAPTER_ERROR',
        'Model stream ended inside an SSE frame'
      );
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (!done) cancel();
    reader.releaseLock();
  }
}

/** Decode a provider's JSON SSE event and surface in-band error responses. */
export function parseModelSseJson(
  frame: ModelSseFrame,
  provider: string
): JsonObject {
  let value: unknown;
  try {
    value = JSON.parse(frame.data);
  } catch {
    // Do not include model output in parser errors.
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new AgentPlatError(
      'ADAPTER_ERROR',
      `${provider} returned an invalid stream event`
    );
  }
  const payload = value as JsonObject;
  if (
    frame.event === 'error' ||
    payload.type === 'error' ||
    payload.error != null
  ) {
    throw new AgentPlatError(
      'ADAPTER_ERROR',
      `${provider} reported a stream error`,
      {
        details: payload.error,
      }
    );
  }
  return payload;
}
