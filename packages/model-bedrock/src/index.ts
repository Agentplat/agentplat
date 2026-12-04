import type {
  ChatMessage,
  ModelAdapter,
  ModelFinishReason,
  ModelUsage,
} from "@agentplat/model";

type TextBlock = { text: string };
type CachePoint = { cachePoint: { type: "default" } };
type InputBlock = TextBlock | CachePoint;

export interface BedrockConverseInput {
  modelId: string;
  system: InputBlock[];
  messages: { role: "user" | "assistant"; content: InputBlock[] }[];
  inferenceConfig: {
    maxTokens?: number;
    temperature?: number;
    stopSequences?: string[];
  };
}

export interface BedrockConverseOutput {
  output?: { message?: { content?: readonly { text?: string }[] } };
  stopReason?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    cacheReadInputTokens?: number;
    cacheWriteInputTokens?: number;
  };
}

export interface BedrockConverseModelOptions {
  modelId: string;
  /** Caller owns the SDK client, workload identity, timeout and retry configuration. */
  converse(
    input: BedrockConverseInput,
    signal?: AbortSignal,
  ): Promise<BedrockConverseOutput>;
  /** Add cache points after the system prompt and up to two earlier user messages. */
  cachePrompt?: boolean;
}

function textBlocks(message: ChatMessage): TextBlock[] {
  if (typeof message.content === "string") {
    if (message.content.trim()) return [{ text: message.content }];
    throw new TypeError("Bedrock Converse messages require text");
  }
  if (!message.content.length)
    throw new TypeError("Bedrock Converse messages require text");
  return message.content.map((part) => {
    if (part.type !== "text" || !part.text.trim()) {
      throw new TypeError("Bedrock Converse messages require text");
    }
    return { text: part.text };
  });
}

const cachePoint = (): CachePoint => ({ cachePoint: { type: "default" } });

function converseMessages(input: ChatMessage[], cache: boolean) {
  const chat = input.filter(
    ({ role }) => role !== "system" && role !== "developer",
  );
  if (chat[0]?.role !== "user" || chat.at(-1)?.role !== "user") {
    throw new TypeError(
      "Bedrock Converse requires a conversation starting and ending with a user message",
    );
  }
  const checkpoints = cache
    ? chat
        .flatMap(({ role }, index) =>
          role === "user" && index < chat.length - 1 ? [index] : [],
        )
        .slice(-2)
    : [];
  const system: InputBlock[] = [];
  const messages: BedrockConverseInput["messages"] = [];
  for (const message of input.slice(0, input.length - chat.length)) {
    if (message.role !== "system" && message.role !== "developer") {
      throw new TypeError(
        "Bedrock Converse requires system instructions before the conversation",
      );
    }
    system.push(...textBlocks(message));
  }
  if (cache && system.length) system.push(cachePoint());
  for (const [index, message] of chat.entries()) {
    if (message.role !== "user" && message.role !== "assistant") {
      throw new TypeError(
        "Bedrock Converse text adapter supports user and assistant messages",
      );
    }
    const content: InputBlock[] = textBlocks(message);
    if (checkpoints.includes(index)) content.push(cachePoint());
    const previous = messages.at(-1);
    if (previous?.role === message.role) previous.content.push(...content);
    else messages.push({ role: message.role, content });
  }
  return { system, messages };
}

function finishReason(value: string | undefined): ModelFinishReason {
  switch (value) {
    case "end_turn":
    case "stop_sequence":
      return "stop";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "length";
    case "content_filtered":
    case "guardrail_intervened":
      return "content_filter";
    case "tool_use":
      return "tool_calls";
    case "malformed_model_output":
    case "malformed_tool_use":
      return "error";
    default:
      return "unknown";
  }
}

function tokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function normalizedUsage(
  raw: BedrockConverseOutput["usage"],
): ModelUsage | undefined {
  if (!raw) return undefined;
  const {
    inputTokens,
    outputTokens,
    totalTokens,
    cacheReadInputTokens,
    cacheWriteInputTokens,
  } = raw;
  const cached = cacheReadInputTokens === undefined ? 0 : cacheReadInputTokens;
  const written =
    cacheWriteInputTokens === undefined ? 0 : cacheWriteInputTokens;
  if (![inputTokens, outputTokens, cached, written].every(tokenCount))
    return undefined;
  // Converse inputTokens excludes both cache categories. AgentPlat includes them.
  const input = inputTokens! + cached + written;
  const total = input + outputTokens!;
  if (
    !tokenCount(total) ||
    (totalTokens !== undefined && totalTokens !== total)
  )
    return undefined;
  return {
    inputTokens: input,
    outputTokens: outputTokens!,
    totalTokens: total,
    ...(cacheReadInputTokens !== undefined && { cachedInputTokens: cached }),
    ...(cacheWriteInputTokens !== undefined && {
      cacheCreationInputTokens: written,
    }),
  };
}

export function createBedrockConverseModel(
  options: BedrockConverseModelOptions,
): ModelAdapter {
  if (!options.modelId.trim() || typeof options.converse !== "function") {
    throw new TypeError("Bedrock Converse configuration is incomplete");
  }
  return {
    id: "bedrock-converse",
    capabilities: {
      streaming: false,
      tools: false,
      structuredOutput: false,
      vision: false,
    },
    async generate(request, context) {
      context.signal?.throwIfAborted();
      if (
        (request.model && request.model !== options.modelId) ||
        request.tools?.length ||
        request.options?.responseFormat === "json"
      ) {
        throw new TypeError(
          "Bedrock Converse adapter requires its configured model and text generation",
        );
      }
      const { maxOutputTokens, temperature, stop } = request.options ?? {};
      const result = await options.converse(
        {
          modelId: options.modelId,
          ...converseMessages(request.messages, options.cachePrompt === true),
          inferenceConfig: {
            ...(maxOutputTokens === undefined
              ? {}
              : { maxTokens: maxOutputTokens }),
            ...(temperature === undefined ? {} : { temperature }),
            ...(stop === undefined ? {} : { stopSequences: stop }),
          },
        },
        context.signal,
      );
      const usage = normalizedUsage(result.usage);
      return {
        model: options.modelId,
        content:
          result.output?.message?.content
            ?.map((part) => part.text ?? "")
            .join("") ?? "",
        finishReason: finishReason(result.stopReason),
        ...(usage && { usage }),
      };
    },
  };
}
