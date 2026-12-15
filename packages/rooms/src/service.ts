import { AgentPlatError } from "@agentplat/core";
import type { AgentPlatID, JsonObject, JsonValue } from "@agentplat/core";
import type { EventPublisher } from "@agentplat/events";
import { canonicalPlannerJson } from "./planner-json.js";
import type {
  AgentRuntime,
  RuntimeCheckpoint,
  RuntimeCheckpointDecision,
} from "@agentplat/runtime";
import { BoundedContextBuilder } from "./context.js";
import {
  conversationReference,
  resolveRoomConversation,
  prepareRoomMessagePage,
} from "./conversations.js";
import type {
  RoomConversationReference,
  RoomMessagePageInput,
  RoomMessagePage,
} from "./conversations.js";
import { roomEventPage } from "./event-page.js";
import type { RoomEventPage, RoomEventPageInput } from "./event-page.js";
import type {
  ActionLevel,
  Approval,
  ApprovalStatus,
  Artifact,
  ArtifactProvenance,
  ArtifactVersion,
  DomainEvent,
  MemoryEntry,
  MemoryScope,
  Participant,
  Policy,
  Room,
  RoomEventType,
  RoomMessage,
  RoomRun,
  RoomState,
  RoomStatus,
  RoomTask,
} from "./models.js";
import { BasicPolicyEngine } from "./policy.js";
import type {
  RoomRepository,
  RoomRepositoryReader,
  RoomRepositoryTransaction,
} from "./repository.js";
import type { AgentRoomCoordinationState } from "./coordination-runtime.js";
import type { RoomExecutionGovernancePortV1 } from "./agent-execution.js";
import type {
  PromoteSessionToRoomInput,
  SessionRoomPromotion,
} from "./promotion.js";

const participantTypes = new Set(["human", "agent"]);
const messageRoles = new Set(["human", "agent", "system", "tool"]);
const actionLevels = new Set(["read", "draft", "execute", "external_write"]);
const approvalTargetTypes = new Set(["room", "task", "artifact", "action"]);
const memoryScopes = new Set([
  "ephemeral",
  "agent",
  "role",
  "room",
  "artifact",
  "organization",
]);
const memoryRetentions = new Set(["transient", "session", "durable", "until"]);

/** Select whether a completed runtime response must contain a final delivery. */
export type RoomTaskOutputAcceptance = "legacy" | "strict";

export interface RoomServiceOptions {
  repository: RoomRepository;
  runtime?: AgentRuntime;
  eventPublisher?: EventPublisher;
  policyEngine?: BasicPolicyEngine;
  contextBuilder?: BoundedContextBuilder;
  idGenerator?: () => string;
  clock?: () => Date;
  /** Runtime timeout and recovery lease. Defaults to five minutes. */
  runTimeoutMs?: number;
  /** Opt-in fail-closed enforcement for tools and external writes. */
  requireProtectedActionCheckpoints?: boolean;
  /**
   * Delivery policy for the service profile or selected tasks. Strict acceptance
   * requires non-empty artifact content, a final finish reason when supplied,
   * and no pending tool calls. Defaults to legacy completion behavior.
   */
  taskOutputAcceptance?:
    | RoomTaskOutputAcceptance
    | ((task: Readonly<RoomTask>) => RoomTaskOutputAcceptance);
  /** Explicit governed profile. Every run must bind current admitted governance. */
  executionGovernance?: RoomExecutionGovernancePortV1;
  /** Reject construction when a deployment requires governance but omitted its port. */
  requireGovernedExecution?: boolean;
  automaticCoordination?: {
    coordinationId?(input: { tenantId: string; roomId: string }): string;
  };
  onEventPublishError?: (error: unknown, event: DomainEvent) => void;
}

export interface CreateRoomInput {
  id?: AgentPlatID;
  parentRoomId?: AgentPlatID;
  title: string;
  goal: string;
  metadata?: Room["metadata"];
  createdBy?: AgentPlatID;
}

export interface AddParticipantInput {
  id?: AgentPlatID;
  type: Participant["type"];
  displayName: string;
  role: string;
  authorityLevel?: number;
  permissions?: string[];
  boundaries?: string[];
  memoryScope?: MemoryScope;
  runtime?: Participant["runtime"];
  metadata?: Participant["metadata"];
}

export interface CreateTaskInput extends RoomConversationReference {
  id?: AgentPlatID;
  stepId: string;
  assignedParticipantId?: AgentPlatID;
  assignedRole?: string;
  instruction: string;
  expectedOutput: string;
  expectedArtifactKind: string;
  dependencies?: AgentPlatID[];
  acceptanceCriteria?: string[];
  actionLevel?: ActionLevel;
  approvalRequired?: boolean;
  toolIds?: string[];
  metadata?: RoomTask["metadata"];
}

/** Durable-start and governed-checkpoint callbacks for one Room task run. */
export interface RunTaskHooks {
  onStarted?(input: {
    run: RoomRun;
    task: RoomTask;
    participant: Participant;
    contextSnapshotId: AgentPlatID;
  }): Promise<void>;
  onCheckpoint?(input: {
    checkpoint: RuntimeCheckpoint;
    run: RoomRun;
    task: RoomTask;
    participant: Participant;
    payload?: JsonObject;
  }): Promise<RuntimeCheckpointDecision>;
}

export interface CreateArtifactInput {
  id?: AgentPlatID;
  type: string;
  title: string;
  content: JsonValue;
  contentType?: string;
  authors?: AgentPlatID[];
  provenance?: Partial<ArtifactProvenance>;
  assumptions?: string[];
  risks?: string[];
  createdBy?: AgentPlatID;
  metadata?: Artifact["metadata"];
}

export interface CreatePolicyInput {
  id?: AgentPlatID;
  name: string;
  allowedActions?: string[];
  deniedActions?: string[];
  requiredApprovals?: string[];
  escalationRules?: JsonObject[];
  toolPermissions?: string[];
  memoryAccessRules?: MemoryScope[];
}

export interface WriteMemoryInput {
  id?: AgentPlatID;
  scope: MemoryScope;
  scopeId?: AgentPlatID;
  content: JsonValue;
  source: string;
  confidence?: number;
  retention?: MemoryEntry["retention"];
  retainUntil?: string;
  provenance?: JsonObject;
}

interface MutationResult<T> {
  value: T;
  events: DomainEvent[];
}

export class RoomService {
  private readonly repository: RoomRepository;
  private readonly runtime?: AgentRuntime;
  private readonly eventPublisher?: EventPublisher;
  private readonly policyEngine: BasicPolicyEngine;
  private readonly contextBuilder: BoundedContextBuilder;
  private readonly usesDefaultContextBuilder: boolean;
  private readonly idGenerator: () => string;
  private readonly clock: () => Date;
  private readonly runTimeoutMs: number;
  private readonly runLeaseGraceMs: number;
  private readonly requireProtectedActionCheckpoints: boolean;
  private readonly taskOutputAcceptance: RoomServiceOptions["taskOutputAcceptance"];
  private readonly executionGovernance?: RoomExecutionGovernancePortV1;
  private readonly automaticCoordination?: RoomServiceOptions["automaticCoordination"];
  private readonly onEventPublishError: (
    error: unknown,
    event: DomainEvent,
  ) => void;

  constructor(options: RoomServiceOptions) {
    this.repository = options.repository;
    this.runtime = options.runtime;
    this.eventPublisher = options.eventPublisher;
    this.policyEngine = options.policyEngine ?? new BasicPolicyEngine();
    this.idGenerator =
      options.idGenerator ?? (() => globalThis.crypto.randomUUID());
    this.clock = options.clock ?? (() => new Date());
    this.contextBuilder =
      options.contextBuilder ??
      new BoundedContextBuilder({ clock: this.clock });
    this.usesDefaultContextBuilder = options.contextBuilder === undefined;
    this.runTimeoutMs = options.runTimeoutMs ?? 300_000;
    this.requireProtectedActionCheckpoints =
      (options.requireProtectedActionCheckpoints ?? false) ||
      !!options.executionGovernance;
    this.taskOutputAcceptance = options.taskOutputAcceptance;
    this.executionGovernance = options.executionGovernance;
    if (options.requireGovernedExecution && !this.executionGovernance) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Governed Room execution requires a governance port",
      );
    }
    this.automaticCoordination = options.automaticCoordination;
    if (!Number.isInteger(this.runTimeoutMs) || this.runTimeoutMs <= 0) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "runTimeoutMs must be a positive integer",
      );
    }
    // Leave enough time for the timeout handler to fence and persist a failed
    // run before another process can recover the lease.
    this.runLeaseGraceMs = Math.min(
      30_000,
      Math.max(1_000, Math.ceil(this.runTimeoutMs * 0.1)),
    );
    this.onEventPublishError = options.onEventPublishError ?? (() => undefined);
  }

  async createRoom(tenantId: string, input: CreateRoomInput): Promise<Room> {
    this.required(tenantId, "tenantId");
    this.required(input.title, "title");
    this.required(input.goal, "goal");
    const result = await this.repository.transaction(
      tenantId,
      async (transaction) => {
        if (input.parentRoomId) {
          const parent = await transaction.getRoom(
            tenantId,
            input.parentRoomId,
          );
          if (!parent) throw this.notFound("Parent room", input.parentRoomId);
          this.assertRoomWritable(parent);
        }
        const now = this.now();
        const room: Room = {
          id: input.id ?? this.id(),
          tenantId,
          parentRoomId: input.parentRoomId,
          title: input.title.trim(),
          goal: input.goal.trim(),
          status: "active",
          metadata: input.metadata,
          createdBy: input.createdBy,
          createdAt: now,
          updatedAt: now,
        };
        const events = [
          this.event(
            tenantId,
            room.id,
            input.parentRoomId ? "subroom_created" : "room_created",
            {
              roomId: room.id,
              parentRoomId: room.parentRoomId ?? null,
              title: room.title,
            },
            input.createdBy,
          ),
        ];
        await transaction.insertRoom(room);
        await this.appendEvents(transaction, events);
        return { value: room, events };
      },
    );
    await this.publish(result.events);
    return result.value;
  }

  /** Atomically promote one Session transcript into existing Room models. */
  async promoteSessionToRoom(
    input: PromoteSessionToRoomInput,
  ): Promise<SessionRoomPromotion> {
    this.required(input.tenantId, "tenantId");
    this.required(input.session.sessionId, "sessionId");
    this.required(input.room.title, "title");
    this.required(input.room.goal, "goal");
    if (
      input.session.status !== "completed" &&
      input.allowIncomplete !== true
    ) {
      throw new AgentPlatError(
        "CONFLICT",
        `Session "${input.session.sessionId}" is ${input.session.status}; set allowIncomplete to preserve its partial transcript`,
        { statusCode: 409 },
      );
    }
    const sourceSpeakers = new Map<string, (typeof input.speakers)[number]>();
    for (const speaker of input.speakers) {
      this.required(speaker.id, "speaker.id");
      this.required(speaker.name, "speaker.name");
      if (sourceSpeakers.has(speaker.id)) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          `Session speaker "${speaker.id}" is duplicated`,
        );
      }
      sourceSpeakers.set(speaker.id, speaker);
    }
    for (const message of input.session.history) {
      if (!sourceSpeakers.has(message.speakerId)) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          `Session speaker "${message.speakerId}" is missing from promotion input`,
        );
      }
    }

    const result = await this.repository.transaction(
      input.tenantId,
      async (transaction) => {
        const now = this.now();
        const room: Room = {
          id: input.room.id ?? this.id(),
          tenantId: input.tenantId,
          title: input.room.title.trim(),
          goal: input.room.goal.trim(),
          status: "active",
          createdBy: input.room.createdBy,
          createdAt: now,
          updatedAt: now,
          metadata: {
            ...(input.room.metadata ?? {}),
            sourceSessionId: input.session.sessionId,
            sourceSessionStatus: input.session.status,
            sourceSessionStopReason: input.session.stopReason,
            sourceSessionUsage: input.session.usage,
            sourceSessionTurns: input.session.turnsCompleted,
            sourceSessionRounds: input.session.roundsCompleted,
            sourceSessionDurationMs: input.session.durationMs,
            ...(input.session.estimatedCostUsd === undefined
              ? {}
              : {
                  sourceSessionEstimatedCostUsd: input.session.estimatedCostUsd,
                }),
            promotionVersion: 1,
          },
        };
        const events: DomainEvent[] = [
          this.event(
            input.tenantId,
            room.id,
            "room_created",
            {
              roomId: room.id,
              parentRoomId: null,
              title: room.title,
              sourceSessionId: input.session.sessionId,
            },
            input.room.createdBy,
          ),
        ];
        await transaction.insertRoom(room);

        const participantId =
          input.participantId ??
          ((speaker: (typeof input.speakers)[number], roomId: string) =>
            `${roomId}:speaker:${speaker.id}`);
        const participantBySpeaker = new Map<string, Participant>();
        const speakerByParticipantId = new Map<string, string>();
        const participants: Participant[] = [];
        for (const speaker of input.speakers) {
          const id = participantId(speaker, room.id);
          const mappedSpeaker = speakerByParticipantId.get(id);
          if (mappedSpeaker) {
            throw new AgentPlatError(
              "VALIDATION_ERROR",
              `Session speakers "${mappedSpeaker}" and "${speaker.id}" map to participant "${id}"`,
            );
          }
          speakerByParticipantId.set(id, speaker.id);
          const existing = await transaction.getParticipant(input.tenantId, id);
          if (existing && existing.type !== "agent") {
            throw new AgentPlatError(
              "CONFLICT",
              `Session speaker "${speaker.id}" cannot reuse non-agent participant "${id}"`,
              { statusCode: 409 },
            );
          }
          const participant: Participant = existing ?? {
            id,
            tenantId: input.tenantId,
            type: "agent",
            displayName: speaker.name,
            role: speaker.description ?? speaker.name,
            authorityLevel: 0,
            permissions: [],
            boundaries: [],
            runtime: {
              platform: speaker.platform,
              modelName: speaker.modelName,
              instructions: speaker.instructions,
              config: speaker.config,
            },
            metadata: {
              ...(speaker.metadata ?? {}),
              sourceSessionId: input.session.sessionId,
              sourceSpeakerId: speaker.id,
              promotionVersion: 1,
            },
            createdAt: now,
            updatedAt: now,
          };
          if (!existing) await transaction.insertParticipant(participant);
          await transaction.addRoomParticipant({
            tenantId: input.tenantId,
            roomId: room.id,
            participantId: id,
            joinedAt: now,
          });
          participants.push(participant);
          participantBySpeaker.set(speaker.id, participant);
          events.push(
            this.event(
              input.tenantId,
              room.id,
              "participant_added",
              {
                roomId: room.id,
                participantId: id,
                participantType: participant.type,
                role: participant.role,
                sourceSpeakerId: speaker.id,
              },
              input.room.createdBy,
            ),
          );
        }

        const messageId =
          input.messageId ??
          ((message: (typeof input.session.history)[number], roomId: string) =>
            `${roomId}:session-turn:${message.turn}`);
        const messages: RoomMessage[] = [];
        for (const source of input.session.history) {
          const participant = participantBySpeaker.get(source.speakerId);
          if (!participant) continue;
          const message: RoomMessage = {
            id: messageId(source, room.id),
            tenantId: input.tenantId,
            roomId: room.id,
            authorParticipantId: participant.id,
            role: "agent",
            content: source.content,
            metadata: {
              sourceSessionId: input.session.sessionId,
              sourceSpeakerId: source.speakerId,
              sourceRound: source.round,
              sourceTurn: source.turn,
              sourceCreatedAt: source.createdAt,
              promotionVersion: 1,
            },
            createdAt: this.now(),
          };
          await transaction.insertMessage(message);
          messages.push(message);
          events.push(
            this.event(
              input.tenantId,
              room.id,
              "message_created",
              {
                roomId: room.id,
                messageId: message.id,
                role: message.role,
                sourceTurn: source.turn,
              },
              participant.id,
            ),
          );
        }

        await this.appendEvents(transaction, events);
        return {
          value: {
            room,
            participants,
            messages,
            sourceSessionId: input.session.sessionId,
          },
          events,
        };
      },
    );
    await this.publish(result.events);
    return result.value;
  }

  async updateRoom(
    tenantId: string,
    roomId: string,
    input: {
      title?: string;
      goal?: string;
      metadata?: Room["metadata"];
      actorId?: string;
    },
  ): Promise<Room> {
    if (input.title !== undefined) this.required(input.title, "title");
    if (input.goal !== undefined) this.required(input.goal, "goal");
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      const updated: Room = {
        ...room,
        title: input.title?.trim() || room.title,
        goal: input.goal?.trim() || room.goal,
        metadata: input.metadata ?? room.metadata,
        updatedAt: this.now(),
      };
      const event = this.event(
        tenantId,
        roomId,
        "room_updated",
        { roomId },
        input.actorId,
      );
      await transaction.updateRoom(updated);
      await transaction.appendEvent(event);
      return { value: updated, events: [event] };
    });
  }

  async transitionRoom(
    tenantId: string,
    roomId: string,
    action: "pause" | "resume" | "complete" | "archive",
    actorId?: string,
  ): Promise<Room> {
    const transitions: Record<
      typeof action,
      { from: RoomStatus; to: RoomStatus; event: RoomEventType }
    > = {
      pause: { from: "active", to: "paused", event: "room_paused" },
      resume: { from: "paused", to: "active", event: "room_resumed" },
      complete: { from: "active", to: "completed", event: "room_completed" },
      archive: { from: "completed", to: "archived", event: "room_archived" },
    };
    if (!Object.hasOwn(transitions, action)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Room transition action is not supported",
      );
    }
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      const transition = transitions[action];
      if (room.status !== transition.from) {
        throw new AgentPlatError(
          "CONFLICT",
          `Room cannot ${action} from status \"${room.status}\"`,
          { statusCode: 409 },
        );
      }
      if (action === "complete") {
        const state = await transaction.getRoomState(tenantId, roomId);
        if (
          state?.tasks.some(
            (task) => !["completed", "canceled"].includes(task.status),
          ) ||
          state?.approvals.some(
            (approval) => approval.status === "requested",
          ) ||
          state?.artifacts.some((artifact) => artifact.status !== "approved") ||
          state?.childRooms.some(
            (child) => !["completed", "archived"].includes(child.status),
          )
        ) {
          throw new AgentPlatError(
            "CONFLICT",
            "Complete tasks and subrooms, resolve approvals, and approve all artifacts before completing the room",
            { statusCode: 409 },
          );
        }
      }
      const now = this.now();
      const updated: Room = {
        ...room,
        status: transition.to,
        updatedAt: now,
        completedAt: action === "complete" ? now : room.completedAt,
        archivedAt: action === "archive" ? now : room.archivedAt,
      };
      const event = this.event(
        tenantId,
        roomId,
        transition.event,
        { roomId, status: updated.status },
        actorId,
      );
      await transaction.updateRoom(updated);
      await transaction.appendEvent(event);
      return { value: updated, events: [event] };
    });
  }

  async pauseRoom(
    tenantId: string,
    roomId: string,
    actorId?: string,
  ): Promise<Room> {
    return this.transitionRoom(tenantId, roomId, "pause", actorId);
  }

  async resumeRoom(
    tenantId: string,
    roomId: string,
    actorId?: string,
  ): Promise<Room> {
    return this.transitionRoom(tenantId, roomId, "resume", actorId);
  }

  async completeRoom(
    tenantId: string,
    roomId: string,
    actorId?: string,
  ): Promise<Room> {
    return this.transitionRoom(tenantId, roomId, "complete", actorId);
  }

  async archiveRoom(
    tenantId: string,
    roomId: string,
    actorId?: string,
  ): Promise<Room> {
    return this.transitionRoom(tenantId, roomId, "archive", actorId);
  }

  async addParticipant(
    tenantId: string,
    roomId: string,
    input: AddParticipantInput,
    actorId?: string,
  ): Promise<Participant> {
    this.required(input.displayName, "displayName");
    this.required(input.role, "role");
    this.stringArray(input.permissions, "permissions");
    this.stringArray(input.boundaries, "boundaries");
    if (!participantTypes.has(input.type)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "type must be human or agent",
      );
    }
    if (
      !Number.isInteger(input.authorityLevel ?? 0) ||
      (input.authorityLevel ?? 0) < 0
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "authorityLevel must be a non-negative integer",
      );
    }
    if (input.type === "agent" && !input.runtime?.platform) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Agent participants require runtime.platform",
      );
    }
    if (input.runtime)
      this.required(input.runtime.platform, "runtime.platform");
    if (input.memoryScope && !memoryScopes.has(input.memoryScope)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "memoryScope is not supported",
      );
    }
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      const id = input.id ?? this.id();
      const existing = await transaction.getParticipant(tenantId, id);
      const now = this.now();
      const participant: Participant = existing ?? {
        id,
        tenantId,
        type: input.type,
        displayName: input.displayName.trim(),
        role: input.role.trim(),
        authorityLevel: input.authorityLevel ?? 0,
        permissions: input.permissions ?? [],
        boundaries: input.boundaries ?? [],
        memoryScope: input.memoryScope,
        runtime: input.runtime,
        metadata: input.metadata,
        createdAt: now,
        updatedAt: now,
      };
      if (!existing) await transaction.insertParticipant(participant);
      await transaction.addRoomParticipant({
        tenantId,
        roomId,
        participantId: id,
        joinedAt: now,
      });
      const event = this.event(
        tenantId,
        roomId,
        "participant_added",
        {
          roomId,
          participantId: id,
          participantType: participant.type,
          role: participant.role,
        },
        actorId,
      );
      await transaction.appendEvent(event);
      return { value: participant, events: [event] };
    });
  }

  async sendMessage(
    tenantId: string,
    roomId: string,
    input: {
      id?: string;
      /** Exact replay returns the persisted message; requires an explicit id. */
      idempotent?: boolean;
      authorParticipantId?: string;
      startThread?: boolean;
      threadId?: string;
      replyToMessageId?: string;
      targetParticipantId?: string;
      role: RoomMessage["role"];
      content: string;
      metadata?: RoomMessage["metadata"];
    },
  ): Promise<RoomMessage> {
    input = structuredClone(input);
    this.required(input.content, "content");
    if (input.idempotent) this.required(input.id ?? "", "id");
    if (!messageRoles.has(input.role)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "role is not a supported message role",
      );
    }
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      if (input.authorParticipantId) {
        await this.requireRoomParticipant(
          transaction,
          tenantId,
          roomId,
          input.authorParticipantId,
        );
      }
      if (input.targetParticipantId !== undefined) {
        this.required(input.targetParticipantId, "targetParticipantId");
        if (transaction.conversationVersion !== 1)
          throw new AgentPlatError(
            "ADAPTER_ERROR",
            "Repository does not support direct message recipients",
          );
        await this.requireRoomParticipant(
          transaction,
          tenantId,
          roomId,
          input.targetParticipantId,
        );
      }
      const messageId = input.id ?? this.id();
      const conversation = await resolveRoomConversation(
        transaction,
        tenantId,
        roomId,
        input,
        { id: messageId, startThread: input.startThread },
      );
      const message: RoomMessage = {
        id: messageId,
        tenantId,
        roomId,
        authorParticipantId: input.authorParticipantId,
        ...conversation,
        ...(input.targetParticipantId !== undefined
          ? { targetParticipantId: input.targetParticipantId }
          : {}),
        role: input.role,
        content: input.content,
        metadata: input.metadata,
        createdAt: this.now(),
      };
      const event = this.event(
        tenantId,
        roomId,
        "message_created",
        {
          roomId,
          messageId: message.id,
          role: message.role,
          ...conversation,
          ...(message.targetParticipantId
            ? { targetParticipantId: message.targetParticipantId }
            : {}),
        },
        input.authorParticipantId,
      );
      if (input.idempotent) {
        if (!transaction.insertMessageIfAbsent)
          throw new AgentPlatError("ADAPTER_ERROR", "Repository does not support idempotent message intake");
        const persisted = await transaction.insertMessageIfAbsent(message);
        if (!persisted.inserted) {
          const old = persisted.message;
          if (
            old.roomId !== message.roomId ||
            old.role !== message.role ||
            old.authorParticipantId !== message.authorParticipantId ||
            old.content !== message.content ||
            old.threadId !== message.threadId ||
            old.replyToMessageId !== message.replyToMessageId ||
            old.targetParticipantId !== message.targetParticipantId ||
            canonicalPlannerJson(old.metadata ?? {}) !==
              canonicalPlannerJson(message.metadata ?? {})
          )
            throw new AgentPlatError(
              "CONFLICT",
              "Message identity has different content or provenance",
            );
          return { value: old, events: [] };
        }
      } else await transaction.insertMessage(message);
      await transaction.appendEvent(event);
      if (
        this.automaticCoordination &&
        (message.role === "human" || message.role === "agent")
      ) {
        await this.enqueueMessageForCoordination(transaction, message);
      }
      return { value: message, events: [event] };
    });
  }

  /** Application authentication/Room authorization remains the host's responsibility. */
  async getMessage(
    tenantId: string,
    roomId: string,
    messageId: string,
  ): Promise<RoomMessage> {
    await this.requireRoom(this.repository, tenantId, roomId);
    if (!this.repository.getMessage)
      throw new AgentPlatError(
        "ADAPTER_ERROR",
        "Repository does not support message lookup",
      );
    const message = await this.repository.getMessage(
      tenantId,
      roomId,
      messageId,
    );
    if (!message)
      throw new AgentPlatError("NOT_FOUND", "Message not found in this Room");
    return message;
  }

  async listMessages(
    tenantId: string,
    roomId: string,
    input: RoomMessagePageInput = {},
  ): Promise<RoomMessagePage> {
    input = structuredClone(input);
    prepareRoomMessagePage(tenantId, roomId, input);
    await this.requireRoom(this.repository, tenantId, roomId);
    if (!this.repository.listMessages)
      throw new AgentPlatError(
        "ADAPTER_ERROR",
        "Repository does not support message pages",
      );
    if (input.threadId)
      await resolveRoomConversation(this.repository, tenantId, roomId, {
        threadId: input.threadId,
      });
    return this.repository.listMessages(tenantId, roomId, input);
  }

  async createTask(
    tenantId: string,
    roomId: string,
    input: CreateTaskInput,
    actorId?: string,
  ): Promise<RoomTask> {
    input = structuredClone(input);
    this.required(input.stepId, "stepId");
    this.required(input.instruction, "instruction");
    this.required(input.expectedOutput, "expectedOutput");
    this.required(input.expectedArtifactKind, "expectedArtifactKind");
    this.stringArray(input.dependencies, "dependencies");
    this.stringArray(input.acceptanceCriteria, "acceptanceCriteria");
    this.stringArray(input.toolIds, "toolIds");
    Object.assign(
      input,
      await resolveRoomConversation(this.repository, tenantId, roomId, input),
    );
    if (input.actionLevel && !actionLevels.has(input.actionLevel)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "actionLevel is not supported",
      );
    }
    if (
      input.approvalRequired !== undefined &&
      typeof input.approvalRequired !== "boolean"
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "approvalRequired must be a boolean",
      );
    }
    let governedTask: RoomTask | undefined;
    if (this.executionGovernance) {
      const state = await this.getRoomState(tenantId, roomId);
      governedTask = this.taskDraft(tenantId, roomId, input, this.now());
      const participant = this.resolveAgentParticipant(state, governedTask);
      governedTask.assignedParticipantId = participant.id;
      await this.executionGovernance.bindRoomTask({
        tenantId,
        participant,
        task: governedTask,
      });
    }
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      await resolveRoomConversation(transaction, tenantId, roomId, input);
      if (input.assignedParticipantId) {
        const assignedParticipant = await this.requireRoomParticipant(
          transaction,
          tenantId,
          roomId,
          input.assignedParticipantId,
        );
        if (assignedParticipant.type !== "agent") {
          throw new AgentPlatError(
            "VALIDATION_ERROR",
            "Executable Room tasks can only be assigned to agent participants",
          );
        }
      }
      for (const dependencyId of input.dependencies ?? []) {
        const dependency = await transaction.getTask(tenantId, dependencyId);
        if (!dependency || dependency.roomId !== roomId) {
          throw new AgentPlatError(
            "VALIDATION_ERROR",
            `Dependency \"${dependencyId}\" is not in this room`,
          );
        }
      }
      const now = this.now();
      const task = governedTask ?? this.taskDraft(tenantId, roomId, input, now);
      if (governedTask)
        await this.requireRoomParticipant(
          transaction,
          tenantId,
          roomId,
          governedTask.assignedParticipantId!,
        );
      const events = [
        this.event(
          tenantId,
          roomId,
          "task_created",
          { roomId, taskId: task.id, stepId: task.stepId },
          actorId,
        ),
      ];
      if (task.assignedParticipantId || task.assignedRole) {
        events.push(
          this.event(
            tenantId,
            roomId,
            "task_assigned",
            {
              roomId,
              taskId: task.id,
              participantId: task.assignedParticipantId ?? null,
              role: task.assignedRole ?? null,
            },
            actorId,
          ),
        );
      }
      await transaction.insertTask(task);
      await this.appendEvents(transaction, events);
      return { value: task, events };
    });
  }

  /** Select the admitted revision, rather than implicitly activating a newer publication. */
  async getExecutionDefinitionRevision(tenantId:string, participant:Participant):Promise<string|undefined> {
    return this.executionGovernance?.definitionForParticipant({tenantId,participant});
  }

  async runTask(
    tenantId: string,
    roomId: string,
    taskId: string,
    hooks: RunTaskHooks = {},
  ): Promise<RoomRun> {
    if (!this.runtime) {
      throw new AgentPlatError(
        "ADAPTER_ERROR",
        "No agent runtime is configured",
      );
    }
    const runId = this.id();
    const snapshotId = this.id();
    const claim = await this.repository.transaction(
      tenantId,
      async (transaction) => {
        const readProjection = this.usesDefaultContextBuilder
          ? transaction.getTaskClaimState?.bind(transaction)
          : undefined;
        const fullState = readProjection
          ? undefined
          : await transaction.getRoomState(tenantId, roomId);
        const room = readProjection
          ? await transaction.getRoom(tenantId, roomId)
          : fullState?.room;
        if (!room) throw this.notFound("Room", roomId);
        if (room.status !== "active") {
          throw new AgentPlatError(
            "CONFLICT",
            "Tasks can only run in active rooms",
            {
              statusCode: 409,
            },
          );
        }
        let currentTask = await transaction.getTask(tenantId, taskId);
        if (!currentTask || currentTask.roomId !== roomId)
          throw this.notFound("Task", taskId);
        const startedAt = this.now();
        const state = readProjection
          ? await readProjection(currentTask, startedAt)
          : fullState;
        if (!state) throw this.notFound("Room", roomId);
        const claimEvents: DomainEvent[] = [];
        if (currentTask.status === "running") {
          const staleRun = state.runs.find(
            (run) =>
              run.taskId === taskId &&
              run.status === "running" &&
              new Date(run.leaseExpiresAt).getTime() <=
                new Date(startedAt).getTime(),
          );
          if (!staleRun) {
            throw new AgentPlatError(
              "CONFLICT",
              "Task was already claimed by another run",
            );
          }
          const staleMessage = "Run lease expired before completion";
          await transaction.updateRun({
            ...staleRun,
            status: "failed",
            errorMessage: staleMessage,
            completedAt: startedAt,
          });
          currentTask = {
            ...currentTask,
            status: "failed",
            errorMessage: staleMessage,
            updatedAt: startedAt,
          };
          await transaction.updateTask(currentTask);
          claimEvents.push(
            this.event(tenantId, roomId, "task_run_failed", {
              roomId,
              taskId,
              runId: staleRun.id,
              error: staleMessage,
              recovered: true,
            }),
          );
        }
        if (!["pending", "failed"].includes(currentTask.status)) {
          throw new AgentPlatError(
            "CONFLICT",
            "Task was already claimed by another run",
          );
        }
        const incompleteDependencyId = currentTask.dependencies.find(
          (id) =>
            state.tasks.find((candidate) => candidate.id === id)?.status !==
            "completed",
        );
        if (incompleteDependencyId) {
          throw new AgentPlatError(
            "CONFLICT",
            `Dependency \"${incompleteDependencyId}\" is missing or not completed`,
          );
        }
        const participant = this.resolveAgentParticipant(state, currentTask);
        const decision = this.policyEngine.evaluateTask(
          currentTask,
          participant,
          state.policies,
        );
        if (!decision.allowed) {
          throw new AgentPlatError("FORBIDDEN", decision.reason, {
            statusCode: 403,
          });
        }
        if (
          decision.approvalRequired &&
          !state.approvals.some(
            (approval) =>
              approval.targetType === "task" &&
              approval.targetId === currentTask.id &&
              approval.action === `task.run.${currentTask.actionLevel}` &&
              approval.status === "approved",
          )
        ) {
          throw new AgentPlatError(
            "FORBIDDEN",
            "Task execution requires a granted approval",
            { statusCode: 403 },
          );
        }
        const context = this.contextBuilder.build(
          fullState ?? {
            ...state,
            room,
            contextSnapshots: [],
            toolCalls: [],
            events: [],
            childRooms: [],
          },
          currentTask,
          participant,
        );
        const running: RoomRun = {
          id: runId,
          tenantId,
          roomId,
          taskId,
          participantId: participant.id,
          runtime: participant.runtime?.platform ?? "unknown",
          status: "running",
          startedAt,
          leaseExpiresAt: new Date(
            new Date(startedAt).getTime() + this.runTimeoutMs,
          ).toISOString(),
        };
        await transaction.updateTask({
          ...currentTask,
          status: "running",
          errorMessage: undefined,
          updatedAt: startedAt,
        });
        await transaction.insertRun(running);
        await transaction.insertContextSnapshot({
          id: snapshotId,
          tenantId,
          roomId,
          taskId,
          runId,
          context,
          createdAt: startedAt,
        });
        const event = this.event(
          tenantId,
          roomId,
          "task_run_started",
          { roomId, taskId, runId, participantId: participant.id },
          participant.id,
        );
        claimEvents.push(event);
        await this.appendEvents(transaction, claimEvents);
        return {
          value: {
            running,
            context,
            participant,
            task: currentTask,
            policies: state.policies,
          },
          events: claimEvents,
        };
      },
    );
    await this.publish(claim.events);
    const { context, participant, task, policies } = claim.value;

    const lostExecutionLease = () =>
      new AgentPlatError(
        "CONFLICT",
        "Run no longer owns the task execution lease",
        { statusCode: 409 },
      );
    const renewExecutionLease = (requireUnexpired: boolean) =>
      this.repository.transaction(tenantId, async (transaction) => {
        const { currentTask, currentRun } = await this.readTaskRun(
          transaction,
          tenantId,
          roomId,
          taskId,
          runId,
        );
        const now = this.now();
        if (
          !currentTask ||
          currentTask.status !== "running" ||
          currentRun?.status !== "running" ||
          (requireUnexpired &&
            Date.parse(currentRun.leaseExpiresAt) <= Date.parse(now))
        ) {
          throw lostExecutionLease();
        }
        const renewed: RoomRun = {
          ...currentRun,
          leaseExpiresAt: this.leaseExpiresAt(now),
        };
        await transaction.updateRun(renewed);
        return renewed;
      });

    // The started event is published after commit. Fence the claim before
    // entering host callbacks in case publication outlasted the original lease.
    let running = await renewExecutionLease(false);
    const startedMs = this.clock().getTime();
    const abortController = new AbortController();
    try {
      const supportsPreAction =
        this.runtime.supportsCheckpoint?.(
          participant.runtime?.platform ?? "mock",
          "pre_action",
        ) === true;
      if (this.executionGovernance && !supportsPreAction) {
        throw new AgentPlatError(
          "FORBIDDEN",
          "Governed Room execution requires pre_action support",
        );
      }
      const executionGate = await this.executionGovernance?.openRoom({
        tenantId,
        participant,
        task,
        supportsPreAction,
      });
      const protectedAction =
        task.actionLevel === "external_write" || task.toolIds.length > 0;
      if (
        this.requireProtectedActionCheckpoints &&
        protectedAction &&
        this.runtime.supportsCheckpoint?.(
          participant.runtime?.platform ?? "mock",
          "pre_action",
        ) !== true
      ) {
        throw new AgentPlatError(
          "FORBIDDEN",
          "Protected Room task requires a pre_action checkpoint-capable Runtime",
        );
      }
      let preActionObserved = false;
      const checkpoint = async (
        checkpointName: RuntimeCheckpoint,
        payload?: JsonObject,
      ): Promise<RuntimeCheckpointDecision> => {
        if (checkpointName === "pre_action") preActionObserved = true;
        const decision = (await hooks.onCheckpoint?.({
          checkpoint: checkpointName,
          run: running,
          task,
          participant,
          payload,
        })) ?? { allowed: true as const };
        if (!decision.allowed) {
          throw new AgentPlatError("FORBIDDEN", decision.reason);
        }
        try {
          await executionGate?.check(checkpointName);
        } catch (error) {
          abortController.abort(error);
          throw error;
        }
        return decision;
      };
      const renewBeforeDispatch = Boolean(
        hooks.onStarted || hooks.onCheckpoint || executionGate,
      );
      if (hooks.onStarted) {
        await hooks.onStarted({
          run: running,
          task,
          participant,
          contextSnapshotId: snapshotId,
        });
      }
      await checkpoint("pre_step");
      const runtimeInput = this.toJson({
        ...context,
        ...(executionGate?.purposeContext
          ? { purposeContext: executionGate.purposeContext }
          : {}),
      });
      const runtimePolicies = this.toJson({ policies });
      if (renewBeforeDispatch) {
        // Host callbacks can await another worker's recovery. Recheck the
        // lease after they return and give the runtime its full timeout.
        running = await renewExecutionLease(true);
      }
      if (Date.parse(running.leaseExpiresAt) <= this.clock().getTime()) {
        throw lostExecutionLease();
      }
      const runtimeResult = await this.withTimeout(
        this.runtime.run(
          {
            id: participant.id,
            tenantId,
            name: participant.displayName,
            instructions: participant.runtime?.instructions,
            platform: participant.runtime?.platform ?? "mock",
            modelName: participant.runtime?.modelName,
            config: participant.runtime?.config,
          },
          {
            input: [runtimeInput],
            mode: "invoke",
            metadata: {
              roomId,
              taskId,
              expectedArtifactKind: task.expectedArtifactKind,
            },
          },
          {
            tenant: { tenantId },
            runId,
            agentId: participant.id,
            signal: abortController.signal,
            policies: runtimePolicies,
            metadata: {
              roomId,
              taskId,
              contextSnapshotId: snapshotId,
              ...(executionGate
                ? { agentGovernance: this.toJson(executionGate.binding) }
                : {}),
            },
            checkpoint: (request) =>
              checkpoint(request.checkpoint, request.payload),
          },
        ),
        this.runTimeoutMs,
        (timeoutError) => abortController.abort(timeoutError),
      );
      if (runtimeResult.status !== "completed") {
        throw new AgentPlatError(
          "ADAPTER_ERROR",
          runtimeResult.errorMessage ?? "Agent runtime did not complete",
        );
      }
      if (
        this.requireProtectedActionCheckpoints &&
        protectedAction &&
        !preActionObserved
      ) {
        throw new AgentPlatError(
          "ADAPTER_ERROR",
          "Runtime completed protected work without invoking pre_action",
        );
      }
      await checkpoint("post_output", {
        output: runtimeResult.output ?? null,
        result: runtimeResult.result ?? null,
      });
      const completedAt = this.now();
      const latencyMs = Math.max(0, this.clock().getTime() - startedMs);
      const artifactOutput = this.parseArtifactOutput(
        runtimeResult.result,
        task,
        runtimeResult.output,
      );
      const acceptance =
        typeof this.taskOutputAcceptance === "function"
          ? this.taskOutputAcceptance(task)
          : this.taskOutputAcceptance;
      if (acceptance === "strict") {
        this.requireFinalTaskOutput(runtimeResult.result, artifactOutput.content);
      }
      return this.mutate(tenantId, async (transaction) => {
        const { currentTask, currentRun } = await this.readTaskRun(
          transaction,
          tenantId,
          roomId,
          taskId,
          runId,
        );
        if (
          !currentTask ||
          currentTask.status !== "running" ||
          currentRun?.status !== "running"
        ) {
          throw new AgentPlatError(
            "CONFLICT",
            "Run no longer owns the task completion lease",
            { statusCode: 409 },
          );
        }
        const artifactId = this.id();
        const artifact: Artifact = {
          id: artifactId,
          tenantId,
          roomId,
          type: artifactOutput.type,
          title: artifactOutput.title,
          status: "draft",
          currentVersion: 1,
          authors: [participant.id],
          provenance: {
            sourceMessageIds: context.provenance.messageIds,
            sourceArtifactIds: context.provenance.artifactIds,
            sourceMemoryIds: context.provenance.memoryIds,
            runId,
          },
          assumptions: artifactOutput.assumptions,
          risks: artifactOutput.risks,
          createdAt: completedAt,
          updatedAt: completedAt,
        };
        const version: ArtifactVersion = {
          id: this.id(),
          tenantId,
          artifactId,
          version: 1,
          content: artifactOutput.content,
          contentType: artifactOutput.contentType,
          createdBy: participant.id,
          createdAt: completedAt,
        };
        const completedRun: RoomRun = {
          ...running,
          status: "completed",
          output: runtimeResult.output,
          latencyMs,
          completedAt,
        };
        await transaction.insertArtifact(artifact, version);
        await transaction.updateTask({
          ...currentTask,
          status: "completed",
          errorMessage: undefined,
          updatedAt: completedAt,
          completedAt,
        });
        await transaction.updateRun(completedRun);
        const events = [
          this.event(
            tenantId,
            roomId,
            "artifact_created",
            { roomId, artifactId, taskId, runId },
            participant.id,
          ),
          this.event(
            tenantId,
            roomId,
            "task_run_completed",
            { roomId, taskId, runId, artifactId },
            participant.id,
          ),
        ];
        await this.appendEvents(transaction, events);
        return { value: completedRun, events };
      });
    } catch (error) {
      const failedAt = this.now();
      const message =
        error instanceof Error ? error.message : "Agent runtime failed";
      await this.mutate(tenantId, async (transaction) => {
        const { currentTask, currentRun } = await this.readTaskRun(
          transaction,
          tenantId,
          roomId,
          taskId,
          runId,
        );
        if (
          !currentTask ||
          currentTask.status !== "running" ||
          currentRun?.status !== "running"
        ) {
          return { value: currentRun ?? running, events: [] };
        }
        const failedRun: RoomRun = {
          ...running,
          status: "failed",
          errorMessage: message,
          completedAt: failedAt,
        };
        await transaction.updateTask({
          ...currentTask,
          status: "failed",
          errorMessage: message,
          updatedAt: failedAt,
        });
        await transaction.updateRun(failedRun);
        const event = this.event(tenantId, roomId, "task_run_failed", {
          roomId,
          taskId,
          runId,
          error: message,
        });
        await transaction.appendEvent(event);
        return { value: failedRun, events: [event] };
      });
      throw error;
    }
  }

  private async readTaskRun(
    transaction: RoomRepositoryTransaction,
    tenantId: string,
    roomId: string,
    taskId: string,
    runId: string,
  ) {
    let currentRun: RoomRun | undefined;
    if (transaction.getRoomRun) {
      // Keep the Room lock ahead of the task lock, as in the aggregate read.
      const room = await transaction.getRoom(tenantId, roomId);
      if (room) {
        currentRun = await transaction.getRoomRun(tenantId, roomId, runId);
      }
    } else {
      const state = await transaction.getRoomState(tenantId, roomId);
      currentRun = state?.runs.find((candidate) => candidate.id === runId);
    }
    const currentTask = await transaction.getTask(tenantId, taskId);
    return { currentTask, currentRun };
  }

  async createArtifact(
    tenantId: string,
    roomId: string,
    input: CreateArtifactInput,
  ): Promise<Artifact> {
    this.required(input.type, "type");
    this.required(input.title, "title");
    this.stringArray(input.authors, "authors");
    this.stringArray(input.assumptions, "assumptions");
    this.stringArray(input.risks, "risks");
    this.stringArray(
      input.provenance?.sourceMessageIds,
      "provenance.sourceMessageIds",
    );
    this.stringArray(
      input.provenance?.sourceArtifactIds,
      "provenance.sourceArtifactIds",
    );
    this.stringArray(
      input.provenance?.sourceMemoryIds,
      "provenance.sourceMemoryIds",
    );
    if (input.content === undefined) {
      throw new AgentPlatError("VALIDATION_ERROR", "content is required");
    }
    if (input.contentType !== undefined)
      this.required(input.contentType, "contentType");
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      const now = this.now();
      const artifact: Artifact = {
        id: input.id ?? this.id(),
        tenantId,
        roomId,
        type: input.type,
        title: input.title,
        status: "draft",
        currentVersion: 1,
        authors: input.authors ?? (input.createdBy ? [input.createdBy] : []),
        provenance: {
          sourceMessageIds: input.provenance?.sourceMessageIds ?? [],
          sourceArtifactIds: input.provenance?.sourceArtifactIds ?? [],
          sourceMemoryIds: input.provenance?.sourceMemoryIds ?? [],
          runId: input.provenance?.runId,
        },
        assumptions: input.assumptions ?? [],
        risks: input.risks ?? [],
        metadata: input.metadata,
        createdAt: now,
        updatedAt: now,
      };
      const version: ArtifactVersion = {
        id: this.id(),
        tenantId,
        artifactId: artifact.id,
        version: 1,
        content: input.content,
        contentType: input.contentType ?? "application/json",
        createdBy: input.createdBy,
        createdAt: now,
      };
      const event = this.event(
        tenantId,
        roomId,
        "artifact_created",
        { roomId, artifactId: artifact.id },
        input.createdBy,
      );
      await transaction.insertArtifact(artifact, version);
      await transaction.appendEvent(event);
      return { value: artifact, events: [event] };
    });
  }

  async createArtifactVersion(
    tenantId: string,
    roomId: string,
    artifactId: string,
    input: { content: JsonValue; contentType?: string; createdBy?: string },
  ): Promise<ArtifactVersion> {
    if (input.content === undefined) {
      throw new AgentPlatError("VALIDATION_ERROR", "content is required");
    }
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      const artifact = await transaction.getArtifact(tenantId, artifactId);
      if (!artifact || artifact.roomId !== roomId)
        throw this.notFound("Artifact", artifactId);
      const state = await transaction.getRoomState(tenantId, roomId);
      if (
        state?.approvals.some(
          (approval) =>
            approval.targetType === "artifact" &&
            approval.targetId === artifactId &&
            approval.status === "requested",
        )
      ) {
        throw new AgentPlatError(
          "CONFLICT",
          "Resolve the requested approval before creating a new artifact version",
          { statusCode: 409 },
        );
      }
      const now = this.now();
      const version: ArtifactVersion = {
        id: this.id(),
        tenantId,
        artifactId,
        version: artifact.currentVersion + 1,
        content: input.content,
        contentType: input.contentType ?? "application/json",
        createdBy: input.createdBy,
        createdAt: now,
      };
      await transaction.insertArtifactVersion(version);
      await transaction.updateArtifact({
        ...artifact,
        currentVersion: version.version,
        status: "draft",
        updatedAt: now,
      });
      const event = this.event(
        tenantId,
        roomId,
        "artifact_updated",
        { roomId, artifactId, version: version.version },
        input.createdBy,
      );
      await transaction.appendEvent(event);
      return { value: version, events: [event] };
    });
  }

  async requestApproval(
    tenantId: string,
    roomId: string,
    input: {
      id?: string;
      targetType: Approval["targetType"];
      targetId: string;
      action?: string;
      requestedBy?: string;
      expiresAt?: string;
    },
  ): Promise<Approval> {
    if (!approvalTargetTypes.has(input.targetType)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "targetType is not supported",
      );
    }
    this.required(input.targetId, "targetId");
    if (input.action !== undefined) this.required(input.action, "action");
    let expiresAt: string | undefined;
    if (input.expiresAt !== undefined) {
      const expiration = new Date(input.expiresAt);
      if (!Number.isFinite(expiration.getTime())) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "expiresAt must be a valid ISO date-time",
        );
      }
      expiresAt = expiration.toISOString();
    }
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      let targetVersion: number | undefined;
      let action = input.action;
      if (input.targetType === "artifact") {
        const artifact = await transaction.getArtifact(
          tenantId,
          input.targetId,
        );
        if (!artifact || artifact.roomId !== roomId)
          throw this.notFound("Artifact", input.targetId);
        targetVersion = artifact.currentVersion;
        await transaction.updateArtifact({
          ...artifact,
          status: "pending_approval",
          updatedAt: this.now(),
        });
      } else if (input.targetType === "task") {
        const task = await transaction.getTask(tenantId, input.targetId);
        if (!task || task.roomId !== roomId)
          throw this.notFound("Task", input.targetId);
        action ??= `task.run.${task.actionLevel}`;
      } else if (input.targetType === "room" && input.targetId !== roomId) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "Approval room target must match the current room",
        );
      }
      const state = await transaction.getRoomState(tenantId, roomId);
      if (
        input.requestedBy &&
        !state?.participants.some(
          (participant) => participant.id === input.requestedBy,
        )
      ) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "requestedBy must be a room participant",
        );
      }
      if (
        state?.approvals.some(
          (candidate) =>
            candidate.status === "requested" &&
            candidate.targetType === input.targetType &&
            candidate.targetId === input.targetId &&
            candidate.targetVersion === targetVersion &&
            candidate.action === action,
        )
      ) {
        throw new AgentPlatError(
          "CONFLICT",
          "An approval is already requested for this target and action",
          { statusCode: 409 },
        );
      }
      const now = this.now();
      if (expiresAt && Date.parse(expiresAt) <= Date.parse(now)) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "expiresAt must be later than the approval request",
        );
      }
      const approval: Approval = {
        id: input.id ?? this.id(),
        tenantId,
        roomId,
        targetType: input.targetType,
        targetId: input.targetId,
        targetVersion,
        action,
        status: "requested",
        requestedBy: input.requestedBy,
        expiresAt,
        createdAt: now,
        updatedAt: now,
      };
      const event = this.event(
        tenantId,
        roomId,
        "approval_requested",
        {
          roomId,
          approvalId: approval.id,
          targetType: approval.targetType,
          targetId: approval.targetId,
          targetVersion: approval.targetVersion ?? null,
          expiresAt: approval.expiresAt ?? null,
        },
        input.requestedBy,
      );
      await transaction.insertApproval(approval);
      await transaction.appendEvent(event);
      return { value: approval, events: [event] };
    });
  }

  async resolveApproval(
    tenantId: string,
    approvalId: string,
    status: Exclude<ApprovalStatus, "requested" | "expired">,
    input: { decidedBy: string; comment?: string },
  ): Promise<Approval> {
    this.required(input.decidedBy, "decidedBy");
    if (!["approved", "rejected", "needs_revision"].includes(status)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Approval status is not supported",
      );
    }
    return this.mutate(tenantId, async (transaction) => {
      const approval = await transaction.getApproval(tenantId, approvalId);
      if (!approval) throw this.notFound("Approval", approvalId);
      if (approval.status !== "requested") {
        throw new AgentPlatError(
          "CONFLICT",
          "Approval has already been resolved",
        );
      }
      const state = await transaction.getRoomState(tenantId, approval.roomId);
      if (!state) throw this.notFound("Room", approval.roomId);
      this.assertRoomWritable(state.room);
      const now = this.now();
      if (
        approval.expiresAt &&
        Date.parse(now) >= Date.parse(approval.expiresAt)
      ) {
        throw new AgentPlatError(
          "CONFLICT",
          "Approval has expired and cannot be resolved",
          { statusCode: 409 },
        );
      }
      const decider = state.participants.find(
        (participant) => participant.id === input.decidedBy,
      );
      if (!decider || decider.type !== "human") {
        throw new AgentPlatError(
          "FORBIDDEN",
          "Approvals must be resolved by a human room participant",
        );
      }
      const approvalPermissions = [
        "*",
        "approve",
        "approval.resolve",
        `approve:${approval.targetType}`,
        ...(approval.action ? [`approve:${approval.action}`] : []),
      ];
      if (
        !decider.permissions.some((permission) =>
          approvalPermissions.includes(permission),
        )
      ) {
        throw new AgentPlatError(
          "FORBIDDEN",
          "Participant does not have permission to resolve this approval",
        );
      }
      const resolved: Approval = {
        ...approval,
        status,
        decidedBy: input.decidedBy,
        comment: input.comment,
        updatedAt: now,
        decidedAt: now,
      };
      await transaction.updateApproval(resolved);
      if (approval.targetType === "artifact") {
        const artifact = await transaction.getArtifact(
          tenantId,
          approval.targetId,
        );
        if (!artifact || artifact.roomId !== approval.roomId) {
          throw this.notFound("Artifact", approval.targetId);
        }
        if (artifact.currentVersion !== approval.targetVersion) {
          throw new AgentPlatError(
            "CONFLICT",
            "Approval does not target the artifact current version",
            { statusCode: 409 },
          );
        }
        await transaction.updateArtifact({
          ...artifact,
          status,
          updatedAt: now,
        });
      } else if (approval.targetType === "task") {
        const task = await transaction.getTask(tenantId, approval.targetId);
        if (!task || task.roomId !== approval.roomId) {
          throw this.notFound("Task", approval.targetId);
        }
      } else if (
        approval.targetType === "room" &&
        approval.targetId !== approval.roomId
      ) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "Approval room target is invalid",
        );
      }
      const eventTypes: Record<typeof status, RoomEventType> = {
        approved: "approval_granted",
        rejected: "approval_rejected",
        needs_revision: "approval_needs_revision",
      };
      const event = this.event(
        tenantId,
        approval.roomId,
        eventTypes[status],
        { roomId: approval.roomId, approvalId, targetId: approval.targetId },
        input.decidedBy,
      );
      await transaction.appendEvent(event);
      return { value: resolved, events: [event] };
    });
  }

  async expireApproval(
    tenantId: string,
    approvalId: string,
    input: { expiredBy?: string; expectedExpiresAt?: string } = {},
  ): Promise<Approval> {
    if (input.expiredBy !== undefined)
      this.required(input.expiredBy, "expiredBy");
    if (input.expectedExpiresAt !== undefined) {
      const expected = new Date(input.expectedExpiresAt);
      if (!Number.isFinite(expected.getTime())) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "expectedExpiresAt must be a valid ISO date-time",
        );
      }
      input = { ...input, expectedExpiresAt: expected.toISOString() };
    }
    return this.mutate(tenantId, async (transaction) => {
      const approval = await transaction.getApproval(tenantId, approvalId);
      if (!approval) throw this.notFound("Approval", approvalId);
      if (
        input.expectedExpiresAt !== undefined &&
        approval.expiresAt !== input.expectedExpiresAt
      ) {
        throw new AgentPlatError(
          "CONFLICT",
          "Approval expiration binding changed",
          { statusCode: 409 },
        );
      }
      if (approval.status === "expired") return { value: approval, events: [] };
      if (approval.status !== "requested") {
        throw new AgentPlatError(
          "CONFLICT",
          "Approval has already been resolved",
          { statusCode: 409 },
        );
      }
      if (!approval.expiresAt) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "Approval does not declare an expiration",
        );
      }
      const state = await transaction.getRoomState(tenantId, approval.roomId);
      if (!state) throw this.notFound("Room", approval.roomId);
      this.assertRoomWritable(state.room);
      const now = this.now();
      if (Date.parse(now) < Date.parse(approval.expiresAt)) {
        throw new AgentPlatError(
          "CONFLICT",
          "Approval cannot expire before expiresAt",
          { statusCode: 409 },
        );
      }
      const expired: Approval = {
        ...approval,
        status: "expired",
        expiredBy: input.expiredBy,
        expiredAt: now,
        updatedAt: now,
      };
      await transaction.updateApproval(expired);
      const event = this.event(
        tenantId,
        approval.roomId,
        "approval_expired",
        {
          roomId: approval.roomId,
          approvalId,
          targetId: approval.targetId,
          targetVersion: approval.targetVersion ?? null,
          expiresAt: approval.expiresAt,
        },
        input.expiredBy,
      );
      await transaction.appendEvent(event);
      return { value: expired, events: [event] };
    });
  }

  async createPolicy(
    tenantId: string,
    roomId: string,
    input: CreatePolicyInput,
    actorId?: string,
  ): Promise<Policy> {
    this.required(input.name, "name");
    this.stringArray(input.allowedActions, "allowedActions");
    this.stringArray(input.deniedActions, "deniedActions");
    this.stringArray(input.requiredApprovals, "requiredApprovals");
    this.stringArray(input.toolPermissions, "toolPermissions");
    this.stringArray(input.memoryAccessRules, "memoryAccessRules");
    if (
      input.escalationRules !== undefined &&
      (!Array.isArray(input.escalationRules) ||
        input.escalationRules.some(
          (rule) => !rule || typeof rule !== "object" || Array.isArray(rule),
        ))
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "escalationRules must be an array of objects",
      );
    }
    if (
      (input.memoryAccessRules ?? []).some((scope) => !memoryScopes.has(scope))
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "memoryAccessRules contains an unsupported scope",
      );
    }
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      const now = this.now();
      const policy: Policy = {
        id: input.id ?? this.id(),
        tenantId,
        roomId,
        name: input.name,
        allowedActions: input.allowedActions ?? [],
        deniedActions: input.deniedActions ?? [],
        requiredApprovals: input.requiredApprovals ?? [],
        escalationRules: input.escalationRules ?? [],
        toolPermissions: input.toolPermissions ?? [],
        memoryAccessRules: input.memoryAccessRules ?? ["room"],
        createdAt: now,
        updatedAt: now,
      };
      const event = this.event(
        tenantId,
        roomId,
        "policy_created",
        { roomId, policyId: policy.id },
        actorId,
      );
      await transaction.insertPolicy(policy);
      await transaction.appendEvent(event);
      return { value: policy, events: [event] };
    });
  }

  async writeMemory(
    tenantId: string,
    roomId: string,
    input: WriteMemoryInput,
    actorId?: string,
  ): Promise<MemoryEntry> {
    this.required(input.source, "source");
    if (input.content === undefined) {
      throw new AgentPlatError("VALIDATION_ERROR", "content is required");
    }
    if (!memoryScopes.has(input.scope)) {
      throw new AgentPlatError("VALIDATION_ERROR", "scope is not supported");
    }
    if (input.retention && !memoryRetentions.has(input.retention)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "retention is not supported",
      );
    }
    if (input.retention === "until" && !input.retainUntil) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "retainUntil is required when retention is until",
      );
    }
    if (["agent", "role", "artifact"].includes(input.scope) && !input.scopeId) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "scopeId is required for scoped memory",
      );
    }
    if (
      !Number.isFinite(input.confidence ?? 1) ||
      (input.confidence ?? 1) < 0 ||
      (input.confidence ?? 1) > 1
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "confidence must be between 0 and 1",
      );
    }
    if (
      input.retainUntil !== undefined &&
      Number.isNaN(new Date(input.retainUntil).getTime())
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "retainUntil must be a valid ISO date-time",
      );
    }
    return this.mutate(tenantId, async (transaction) => {
      const room = await this.requireRoom(transaction, tenantId, roomId);
      this.assertRoomWritable(room);
      const state = await transaction.getRoomState(tenantId, roomId);
      let scopeId = input.scopeId;
      if (input.scope === "agent") {
        if (
          !state?.participants.some((participant) => participant.id === scopeId)
        ) {
          throw new AgentPlatError(
            "VALIDATION_ERROR",
            "Agent memory scopeId must be a room participant",
          );
        }
      } else if (input.scope === "role") {
        if (
          !state?.participants.some(
            (participant) => participant.role === scopeId,
          )
        ) {
          throw new AgentPlatError(
            "VALIDATION_ERROR",
            "Role memory scopeId must be present in the room",
          );
        }
      } else if (input.scope === "artifact") {
        const artifact = scopeId
          ? await transaction.getArtifact(tenantId, scopeId)
          : undefined;
        if (!artifact || artifact.roomId !== roomId) {
          throw new AgentPlatError(
            "VALIDATION_ERROR",
            "Artifact memory scopeId must belong to the room",
          );
        }
      } else if (input.scope === "organization") {
        if (scopeId && scopeId !== tenantId) {
          throw new AgentPlatError(
            "VALIDATION_ERROR",
            "Organization memory scopeId must match the current tenant",
          );
        }
        scopeId = tenantId;
      } else {
        scopeId = roomId;
      }
      const entry: MemoryEntry = {
        id: input.id ?? this.id(),
        tenantId,
        roomId: input.scope === "organization" ? undefined : roomId,
        scope: input.scope,
        scopeId,
        content: input.content,
        source: input.source,
        confidence: input.confidence ?? 1,
        retention: input.retention ?? "durable",
        retainUntil: input.retainUntil,
        provenance: input.provenance ?? {},
        createdAt: this.now(),
      };
      const event = this.event(
        tenantId,
        roomId,
        "memory_written",
        { roomId, memoryId: entry.id, scope: entry.scope },
        actorId,
      );
      await transaction.insertMemory(entry);
      await transaction.appendEvent(event);
      return { value: entry, events: [event] };
    });
  }

  async getRoomState(tenantId: string, roomId: string): Promise<RoomState> {
    const state = await this.repository.getRoomState(tenantId, roomId);
    if (!state) throw this.notFound("Room", roomId);
    return state;
  }

  async listRooms(tenantId: string): Promise<Room[]> {
    return this.repository.listRooms(tenantId);
  }

  async listEvents(tenantId: string, roomId: string): Promise<DomainEvent[]> {
    if (!(await this.repository.getRoom(tenantId, roomId)))
      throw this.notFound("Room", roomId);
    return this.repository.listEvents(tenantId, roomId);
  }

  async listEventPage(
    tenantId: string,
    roomId: string,
    input: RoomEventPageInput = {},
  ): Promise<RoomEventPage> {
    if (this.repository.listEventPage) {
      await this.requireRoom(this.repository, tenantId, roomId);
      return this.repository.listEventPage(tenantId, roomId, input);
    }
    return roomEventPage(
      roomId,
      await this.listEvents(tenantId, roomId),
      input,
    );
  }

  private async mutate<T>(
    tenantId: string,
    work: (
      transaction: RoomRepositoryTransaction,
    ) => Promise<MutationResult<T>>,
  ): Promise<T> {
    this.required(tenantId, "tenantId");
    const result = await this.repository.transaction(tenantId, work);
    await this.publish(result.events);
    return result.value;
  }

  private async enqueueMessageForCoordination(
    transaction: RoomRepositoryTransaction,
    message: RoomMessage,
  ) {
    if (
      !transaction.getAgentRoomCoordinationState ||
      !transaction.saveAgentRoomCoordinationState
    ) {
      throw new AgentPlatError(
        "ADAPTER_ERROR",
        "Automatic coordination requires repository transaction support",
      );
    }
    const coordinationId =
      this.automaticCoordination?.coordinationId?.({
        tenantId: message.tenantId,
        roomId: message.roomId,
      }) ?? `room:${message.roomId}`;
    const current = await transaction.getAgentRoomCoordinationState(
      message.tenantId,
      message.roomId,
      coordinationId,
    );
    const now = message.createdAt;
    const item = {
      itemId: `message:${message.id}`,
      kind: "message" as const,
      referenceId: message.id,
      status: "pending" as const,
      operationId: `${coordinationId}:message:message:${message.id}`,
      attempts: 0,
      runIds: [],
    };
    const next: AgentRoomCoordinationState = current
      ? {
          ...current,
          revision: current.revision + 1,
          status: "idle",
          items: [...current.items, item],
          updatedAt: now,
        }
      : {
          tenantId: message.tenantId,
          roomId: message.roomId,
          coordinationId,
          revision: 0,
          status: "idle",
          items: [item],
          createdAt: now,
          updatedAt: now,
        };
    if (
      !(await transaction.saveAgentRoomCoordinationState(
        next,
        current?.revision ?? null,
      ))
    ) {
      throw new AgentPlatError(
        "CONFLICT",
        "Automatic coordination inbox changed concurrently",
      );
    }
  }

  private async publish(events: DomainEvent[]): Promise<void> {
    if (!this.eventPublisher) return;
    for (const event of events) {
      try {
        await this.eventPublisher.publish(event);
      } catch (error) {
        try {
          this.onEventPublishError(error, event);
        } catch {
          // State and its durable event already committed. Observability
          // hooks must not change the outcome of the domain operation.
        }
      }
    }
  }

  private async appendEvents(
    transaction: RoomRepositoryTransaction,
    events: DomainEvent[],
  ): Promise<void> {
    for (const event of events) await transaction.appendEvent(event);
  }

  private async requireRoom(
    transaction: RoomRepositoryReader,
    tenantId: string,
    roomId: string,
  ): Promise<Room> {
    const room = await transaction.getRoom(tenantId, roomId);
    if (!room) throw this.notFound("Room", roomId);
    return room;
  }

  private async requireRoomParticipant(
    transaction: RoomRepositoryTransaction,
    tenantId: string,
    roomId: string,
    participantId: string,
  ): Promise<Participant> {
    const state = await transaction.getRoomState(tenantId, roomId);
    const participant = state?.participants.find(
      (item) => item.id === participantId,
    );
    if (!participant) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        `Participant \"${participantId}\" is not in this room`,
      );
    }
    return participant;
  }

  private taskDraft(
    tenantId: string,
    roomId: string,
    input: CreateTaskInput,
    now: string,
  ): RoomTask {
    return {
      id: input.id ?? this.id(),
      tenantId,
      roomId,
      stepId: input.stepId,
      ...conversationReference(input),
      assignedParticipantId: input.assignedParticipantId,
      assignedRole: input.assignedRole,
      instruction: input.instruction,
      expectedOutput: input.expectedOutput,
      expectedArtifactKind: input.expectedArtifactKind,
      dependencies: input.dependencies ?? [],
      acceptanceCriteria: input.acceptanceCriteria ?? [],
      actionLevel: input.actionLevel ?? "execute",
      approvalRequired: input.approvalRequired ?? false,
      toolIds: input.toolIds ?? [],
      status: "pending",
      metadata: input.metadata,
      createdAt: now,
      updatedAt: now,
    };
  }

  private resolveAgentParticipant(
    state: Pick<RoomState, "participants">,
    task: RoomTask,
  ): Participant {
    const participant = task.assignedParticipantId
      ? state.participants.find(
          (candidate) => candidate.id === task.assignedParticipantId,
        )
      : state.participants.find(
          (candidate) =>
            candidate.type === "agent" &&
            (!task.assignedRole || candidate.role === task.assignedRole),
        );
    if (!participant || participant.type !== "agent") {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Task requires an assigned agent participant",
      );
    }
    return participant;
  }

  private assertRoomWritable(room: Room): void {
    if (room.status === "completed" || room.status === "archived") {
      throw new AgentPlatError(
        "CONFLICT",
        `Room is ${room.status} and cannot be modified`,
        { statusCode: 409 },
      );
    }
  }

  private parseArtifactOutput(
    result: JsonObject | undefined,
    task: RoomTask,
    output?: string,
  ): {
    type: string;
    title: string;
    content: JsonValue;
    contentType: string;
    assumptions: string[];
    risks: string[];
  } {
    const candidate = result?.artifact;
    const artifact =
      candidate && typeof candidate === "object" && !Array.isArray(candidate)
        ? (candidate as JsonObject)
        : {};
    const strings = (value: JsonValue | undefined): string[] =>
      Array.isArray(value)
        ? value.filter((item): item is string => typeof item === "string")
        : [];
    return {
      type:
        typeof artifact.type === "string"
          ? artifact.type
          : task.expectedArtifactKind,
      title:
        typeof artifact.title === "string"
          ? artifact.title
          : `${task.stepId} output`,
      content: artifact.content ?? output ?? "",
      contentType:
        typeof artifact.contentType === "string"
          ? artifact.contentType
          : "text/plain",
      assumptions: strings(artifact.assumptions),
      risks: strings(artifact.risks),
    };
  }

  private requireFinalTaskOutput(
    result: JsonObject | undefined,
    content: JsonValue,
  ): void {
    const finishReason = result?.finishReason;
    if (finishReason !== undefined && finishReason !== "stop") {
      throw new AgentPlatError(
        "ADAPTER_ERROR",
        `Room task did not produce a final delivery (finishReason: ${
          typeof finishReason === "string" ? finishReason : "invalid"
        })`,
      );
    }
    const calls = result?.toolCalls;
    if (calls !== undefined && !(Array.isArray(calls) && calls.length === 0)) {
      throw new AgentPlatError(
        "ADAPTER_ERROR",
        "Room task delivery contains pending or invalid tool calls",
      );
    }
    if (
      content === null ||
      (typeof content === "string" && !content.trim()) ||
      (typeof content === "object" && Object.keys(content).length === 0)
    ) {
      throw new AgentPlatError("ADAPTER_ERROR", "Room task delivery is empty");
    }
  }

  private event(
    tenantId: string,
    roomId: string,
    type: RoomEventType,
    payload: JsonObject,
    actorId?: string,
  ): DomainEvent {
    return {
      id: this.id(),
      tenantId,
      roomId,
      type,
      source: "agentplat.rooms",
      subject: { type: "room", id: roomId, tenantId },
      payload,
      metadata: actorId ? { actorId } : undefined,
      actorId,
      occurredAt: this.now(),
    };
  }

  private toJson(value: unknown): JsonObject {
    return JSON.parse(JSON.stringify(value)) as JsonObject;
  }

  private async withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    onTimeout?: (error: AgentPlatError) => void,
  ): Promise<T> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        const error = new AgentPlatError(
          "ADAPTER_ERROR",
          `Agent runtime timed out after ${timeoutMs}ms`,
        );
        try {
          onTimeout?.(error);
        } catch {
          // Cancellation is cooperative. A provider-specific abort hook must
          // not prevent the timeout from fencing the persisted run.
        }
        reject(error);
      }, timeoutMs);
    });
    try {
      return await Promise.race([promise, timedOut]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
  }

  private id(): string {
    return this.idGenerator();
  }

  private leaseExpiresAt(startedAt: string): string {
    return new Date(
      new Date(startedAt).getTime() + this.runTimeoutMs + this.runLeaseGraceMs,
    ).toISOString();
  }

  private now(): string {
    return this.clock().toISOString();
  }

  private required(value: unknown, field: string): void {
    if (typeof value !== "string" || !value.trim()) {
      throw new AgentPlatError("VALIDATION_ERROR", `${field} is required`);
    }
  }

  private stringArray(value: unknown, field: string): void {
    if (
      value !== undefined &&
      (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        `${field} must be an array of strings`,
      );
    }
  }

  private notFound(label: string, id: string): AgentPlatError {
    return new AgentPlatError("NOT_FOUND", `${label} \"${id}\" was not found`, {
      statusCode: 404,
    });
  }
}
