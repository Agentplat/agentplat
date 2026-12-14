import { AgentPlatError } from '@agentplat/core';
import { conversationReference, compareRoomMessages } from './conversations.js';
import type {
  AssembledTaskContext,
  MemoryEntry,
  Participant,
  RoomState,
  RoomTask,
} from './models.js';

/** Trusted host policy, never a scope selected by model-generated task arguments. */
export type RoomContextSelection = {
  scope: 'room' | 'thread';
  threadId?: string;
  messageIds?: string[];
  artifactIds?: string[];
  memoryIds?: string[];
};

export interface ContextBuilderOptions {
  transcriptLimit?: number;
  artifactLimit?: number;
  memoryLimit?: number;
  clock?: () => Date;
  /** Explicit host grant for coordinator access or selected cross-thread evidence. */
  selectContext?(
    state: RoomState,
    task: RoomTask,
    participant: Participant,
  ): RoomContextSelection;
  maximumContextBytes?: number;
  /** Host-selected model profile for the serialized Room context. */
  budgetProfile?: RoomContextBudgetProfile;
}

export type RoomContextSection = 'transcript' | 'artifacts' | 'memory';

export interface RoomContextBudgetProfile {
  modelId: string;
  maximumBytes: number;
  maximumTokens: number;
  /** Count tokens for this model and serialization, with any host reserves applied to the limit. */
  countTokens(serializedContext: string, modelId: string): number;
  /** Oldest first within each section. Defaults to transcript, artifacts, memory. */
  dropOrder?: readonly RoomContextSection[];
  /** Protect the task reply, or also fall back to its thread root when there is no reply. */
  referenceMessage?: 'reply' | 'reply-or-thread-root';
}

const defaultDropOrder = ['transcript', 'artifacts', 'memory'] as const;

export class BoundedContextBuilder {
  private readonly transcriptLimit: number;
  private readonly artifactLimit: number;
  private readonly memoryLimit: number;
  private readonly clock: () => Date;
  private readonly selectContext?: ContextBuilderOptions['selectContext'];
  private readonly maximumContextBytes?: number;
  private readonly profile?: RoomContextBudgetProfile;

  constructor(options: ContextBuilderOptions = {}) {
    this.transcriptLimit = this.validLimit(
      options.transcriptLimit ?? 20,
      'transcriptLimit'
    );
    this.artifactLimit = this.validLimit(
      options.artifactLimit ?? 10,
      'artifactLimit'
    );
    this.memoryLimit = this.validLimit(
      options.memoryLimit ?? 20,
      'memoryLimit'
    );
    this.clock = options.clock ?? (() => new Date());
    this.selectContext = options.selectContext;
    this.maximumContextBytes =
      options.maximumContextBytes === undefined
        ? undefined
        : this.validLimit(options.maximumContextBytes, 'maximumContextBytes');
    if (options.budgetProfile) {
      const { dropOrder = defaultDropOrder, ...profile } = options.budgetProfile;
      this.validLimit(profile.maximumBytes, 'maximumBytes');
      this.validLimit(profile.maximumTokens, 'maximumTokens');
      if (
        !profile.modelId.trim() ||
        defaultDropOrder.some((section) => !dropOrder.includes(section)) ||
        dropOrder.length !== defaultDropOrder.length ||
        (profile.referenceMessage !== undefined &&
          !['reply', 'reply-or-thread-root'].includes(profile.referenceMessage))
      ) {
        throw new AgentPlatError('VALIDATION_ERROR', 'Invalid context budget profile');
      }
      this.profile = { ...profile, dropOrder: [...dropOrder] };
    }
  }

  build(
    state: RoomState,
    task: RoomTask,
    participant: Participant
  ): AssembledTaskContext {
    if (
      task.roomId !== state.room.id ||
      task.tenantId !== state.room.tenantId
    ) {
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        'Task does not belong to the room'
      );
    }
    // Validate membership even with memoryLimit=0 and before invoking host policy.
    const readableMemory = readableRoomMemory(state, participant, this.clock());
    const selection =
      this.selectContext?.(
        structuredClone(state),
        structuredClone(task),
        structuredClone(participant),
      ) ??
      (task.threadId
        ? { scope: 'thread' as const, threadId: task.threadId }
        : { scope: 'room' as const });
    if (!['room', 'thread'].includes(selection.scope))
      throw new AgentPlatError('VALIDATION_ERROR', 'Invalid context scope');
    const threadId =
      selection.scope === 'thread'
        ? (selection.threadId ?? task.threadId)
        : undefined;
    const messages = state.messages.filter(
      (message) =>
        message.tenantId === state.room.tenantId &&
        message.roomId === state.room.id,
    );
    if (selection.scope === 'thread') {
      const root = messages.find((message) => message.id === threadId);
      if (
        !root ||
        root.replyToMessageId ||
        (root.threadId && root.threadId !== root.id)
      )
        throw new AgentPlatError(
          'VALIDATION_ERROR',
          'Context thread is not a root in this Room',
        );
      if (
        task.replyToMessageId &&
        !messages.some(
          (message) =>
            message.id === task.replyToMessageId &&
            (message.threadId ?? message.id) === task.threadId,
        )
      )
        throw new AgentPlatError(
          'VALIDATION_ERROR',
          'Task reply is not in its thread',
        );
    }
    const selectedMessages = messages.filter(
      (message) =>
        !threadId ||
        (message.threadId ?? message.id) === threadId ||
        selection.messageIds?.includes(message.id),
    );
    const selectedMessageIds = new Set(
      selectedMessages.map((message) => message.id),
    );
    for (const id of selection.messageIds ?? [])
      if (!selectedMessageIds.has(id))
        throw new AgentPlatError(
          'FORBIDDEN',
          'Selected message is not in this Room',
        );
    const transcript = selectedMessages
      .sort(compareRoomMessages)
      .slice(this.startFor(this.transcriptLimit));
    const referenceId = task.replyToMessageId ??
      (this.profile?.referenceMessage === 'reply-or-thread-root' ? task.threadId : undefined);
    const anchor = referenceId &&
      selectedMessages.find((message) => message.id === referenceId);
    if (this.profile && referenceId && (!anchor || this.transcriptLimit === 0)) {
      throw new AgentPlatError('VALIDATION_ERROR', 'Required reference message is unavailable in context');
    }
    if (
      this.transcriptLimit > 0 &&
      anchor &&
      !transcript.some((message) => message.id === anchor.id)
    ) {
      transcript.shift();
      transcript.push(anchor);
      transcript.sort(compareRoomMessages);
    }
    const eligibleArtifacts = state.artifacts
      .filter(
        (artifact) =>
          artifact.tenantId === state.room.tenantId &&
          artifact.roomId === state.room.id &&
          (!threadId ||
            selection.artifactIds?.includes(artifact.id) ||
            (artifact.provenance.sourceMessageIds.length > 0 &&
              artifact.provenance.sourceMessageIds.every((id) =>
                selectedMessageIds.has(id),
              ))),
      )
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt));
    const artifacts = eligibleArtifacts
      .slice(this.startFor(this.artifactLimit))
      .map(({ versions, ...artifact }) => {
        const current = versions.find(
          (version) => version.version === artifact.currentVersion
        );
        return {
          ...artifact,
          content: current?.content,
          contentType: current?.contentType,
        };
      });
    const eligibleMemory = readableMemory
      .filter(
        (entry) =>
          !threadId ||
          selection.memoryIds?.includes(entry.id) ||
          entry.provenance.threadId === threadId ||
          entry.provenance.shared === true ||
          (entry.scope === 'agent' && entry.scopeId === participant.id),
      );
    const memory = eligibleMemory.slice(this.startFor(this.memoryLimit));

    const context: AssembledTaskContext = {
      agentIdentity: {
        participantId: participant.id,
        displayName: participant.displayName,
        role: participant.role,
        authorityLevel: participant.authorityLevel,
        boundaries: participant.boundaries,
      },
      room: { id: state.room.id, goal: state.room.goal },
      task: {
        id: task.id,
        instruction: task.instruction,
        expectedOutput: task.expectedOutput,
        acceptanceCriteria: task.acceptanceCriteria,
        ...conversationReference(task),
      },
      transcript,
      artifacts,
      memory,
      policies: state.policies,
      provenance: {
        messageIds: transcript.map((message) => message.id),
        artifactIds: artifacts.map((artifact) => artifact.id),
        memoryIds: memory.map((entry) => entry.id),
        ...(threadId
          ? { threadId }
          : {}),
        ...(threadId || this.profile
          ? {
              omittedMessageCount: selectedMessages.length - transcript.length,
            }
          : {}),
        ...(this.profile
          ? {
              omittedArtifactCount: eligibleArtifacts.length - artifacts.length,
              omittedMemoryCount: eligibleMemory.length - memory.length,
            }
          : {}),
      },
    };
    const budget = this.profile
      ? Math.min(this.profile.maximumBytes, this.maximumContextBytes ?? Infinity)
      : this.maximumContextBytes ?? (threadId ? 64_000 : undefined);
    if (budget !== undefined) {
      fitContext(context, budget, referenceId, this.profile);
    }
    return context;
  }

  private validLimit(value: number, name: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        `${name} must be a non-negative integer`
      );
    }
    return value;
  }

  private startFor(limit: number): number {
    return limit === 0 ? Number.POSITIVE_INFINITY : -limit;
  }
}

function fitContext(
  context: AssembledTaskContext,
  budget: number,
  referenceId: string | undefined,
  profile?: RoomContextBudgetProfile,
) {
  const encoder = new TextEncoder();
  const size = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
  let bytes = size(context);
  const { provenance } = context;
  const sectionKeys = {
    transcript: ['messageIds', 'omittedMessageCount'],
    artifacts: ['artifactIds', 'omittedArtifactCount'],
    memory: ['memoryIds', 'omittedMemoryCount'],
  } as const;
  const exceeded = () => {
    if (bytes > budget) return 'byte';
    if (!profile) return;
    const tokens = profile.countTokens(JSON.stringify(context), profile.modelId);
    if (!Number.isSafeInteger(tokens) || tokens < 0)
      throw new AgentPlatError('VALIDATION_ERROR', 'Invalid context token count');
    if (tokens > profile.maximumTokens) return 'token';
  };
  let limit = exceeded();
  for (const section of profile?.dropOrder ?? defaultDropOrder) {
    const entries = context[section];
    const [ids, omitted] = sectionKeys[section];
    while (limit) {
      const index = section === 'transcript'
        ? entries.findIndex((entry) => entry.id !== referenceId)
        : entries.length ? 0 : -1;
      if (index < 0) break;
      // JSON arrays lose one comma each when more than one element remains.
      bytes -= size(entries[index]) + size(provenance[ids][index]) +
        (entries.length > 1 ? 2 : 0);
      entries.splice(index, 1);
      provenance[ids].splice(index, 1);
      const count = provenance[omitted];
      if (count !== undefined) {
        provenance[omitted] = count + 1;
        bytes += String(count + 1).length - String(count).length;
      }
      limit = exceeded();
    }
  }
  if (limit)
    throw new AgentPlatError(
      'VALIDATION_ERROR',
      `Required task context exceeds the ${limit} budget`,
    );
}

/** Shared legacy memory view for context assembly and tool retrieval. */
export function readableRoomMemory(
  state: RoomState,
  participant: Participant,
  now: Date = new Date()
): MemoryEntry[] {
  if (
    participant.tenantId !== state.room.tenantId ||
    !state.participants.some(
      (p) => p.id === participant.id && p.tenantId === participant.tenantId
    )
  ) {
    throw new AgentPlatError(
      'FORBIDDEN',
      'Memory reader is not a Room participant'
    );
  }
  return state.memory
    .filter((entry) => {
      if (entry.tenantId !== state.room.tenantId) return false;
      if (
        entry.retention === 'until' &&
        (!entry.retainUntil ||
          !Number.isFinite(Date.parse(entry.retainUntil)) ||
          Date.parse(entry.retainUntil) <= now.getTime())
      )
        return false;
      const scope = entry.scope;
      const target =
        scope === 'ephemeral' || scope === 'room'
          ? !entry.scopeId || entry.scopeId === state.room.id
          : scope === 'agent'
            ? entry.scopeId === participant.id
            : scope === 'role'
              ? entry.scopeId === participant.role
              : scope === 'artifact'
                ? state.artifacts.some((a) => a.id === entry.scopeId)
                : scope === 'organization' &&
                  entry.scopeId === state.room.tenantId;
      return (
        target &&
        (scope === 'ephemeral' ||
          scope === 'room' ||
          scope === participant.memoryScope ||
          state.policies.some((p) => p.memoryAccessRules.includes(scope)))
      );
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
