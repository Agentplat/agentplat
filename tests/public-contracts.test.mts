import {
  AgentPlat,
  createPersonaInputBuilder,
  createSessionEventReducer,
} from '@agentplat/framework';
import type {
  AgentSseEnvelope,
  AgentStreamEvent,
  ConfigureAgentInput,
  MultiAgentSessionEvent,
  QuickRunInput,
  SessionEventRecord,
} from '@agentplat/framework';
import type { ParseAgentSseOptions } from '@agentplat/streaming';
import type { SessionStreamController } from '@agentplat/framework/browser';
import { createSessionSharedBudgetV1 } from '@agentplat/rooms';
import type { SharedBudgetPrincipalV1, SharedBudgetServiceV1 } from '@agentplat/rooms';
import type { SessionAttemptBudget } from '@agentplat/sessions';

// This file is compiled, not executed. It protects facade-only consumer imports
// and discriminated payload narrowing across the serialized SSE boundary.
function consumeSessionEnvelope(
  envelope: AgentSseEnvelope<MultiAgentSessionEvent>
): void {
  if (envelope.type === 'token') {
    const content: string = envelope.content;
    const speakerId: string = envelope.payload.speaker.id;
    const attemptId: string | undefined = envelope.payload.attemptId;
    void content;
    void speakerId;
    void attemptId;
  }
  if (envelope.type === 'session_completed') {
    const totalTokens: number = envelope.payload.usage.totalTokens;
    void totalTokens;
  }
}

function attachAttemptBudget(
  service: SharedBudgetServiceV1<SharedBudgetPrincipalV1>,
  principal: SharedBudgetPrincipalV1,
): SessionAttemptBudget {
  return createSessionSharedBudgetV1({
    service,
    context: () => principal,
    accountId: 'account',
    category: 'inference',
    maximumMicros: () => 10,
    price: () => ({ inputMicrosPerMillion: 1, outputMicrosPerMillion: 10 }),
  });
}
void attachAttemptBudget;

function consumeRuntimeEnvelope(
  envelope: AgentSseEnvelope<AgentStreamEvent>
): void {
  if (envelope.type === 'token') {
    const content: string = envelope.content;
    void content;
  }
  if (envelope.type === 'completed' && envelope.payload?.usage) {
    const totalTokens: number | undefined = envelope.payload.usage.totalTokens;
    void totalTokens;
  }
}

const quickRunInput: QuickRunInput = {
  instructions: 'Be concise.',
  input: 'Hello',
};
const configureAgentInput: ConfigureAgentInput = {
  provider: 'ollama',
  model: 'llama3.2',
  instructions: 'Be concise.',
};
const configuredAgent = AgentPlat.configure(configureAgentInput);
const browserController: SessionStreamController | undefined = undefined;
const parserOptions: ParseAgentSseOptions<MultiAgentSessionEvent> = {
  strictSequence: true,
};
const personaBuilder = createPersonaInputBuilder();
const sessionReducer = createSessionEventReducer();
const sessionRecord: SessionEventRecord = {
  eventId: 'session-a:1',
  tenantId: 'tenant-a',
  sessionId: 'session-a',
  sequence: 1,
  occurredAt: '2026-07-15T00:00:00.000Z',
  event: {
    type: 'session_started',
    payload: {
      sessionId: 'session-a',
      speakers: [],
      maxRounds: 1,
      historyLimit: 1,
    },
  },
};

void consumeSessionEnvelope;
void consumeRuntimeEnvelope;
void quickRunInput;
void configuredAgent;
void browserController;
void parserOptions;
void personaBuilder;
void sessionReducer;
void sessionRecord;

// Compatible provider presets remain available through the typed facade.
const groqAgent = AgentPlat.configure({
  provider: 'groq',
  model: 'test-model',
  instructions: 'Be concise.',
});
const mistralAgent = AgentPlat.configure({
  provider: 'mistral',
  model: 'test-model',
  instructions: 'Be concise.',
});
void groqAgent;
void mistralAgent;

const azureAgent = AgentPlat.configure({
  provider: 'azure',
  baseURL: 'https://resource.openai.azure.com/openai/v1',
  model: 'deployment-name',
  instructions: 'Be concise.',
  apiKeyResolver: async () => 'execution-token',
});
const bedrockAgent = AgentPlat.configure({
  provider: 'bedrock',
  baseURL: 'https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1',
  model: 'model-id',
  instructions: 'Be concise.',
});
void azureAgent;
void bedrockAgent;
