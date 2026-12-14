import type { AgentPlatID } from "@agentplat/core";
import type {
  Approval,
  Artifact,
  ArtifactVersion,
  ContextSnapshot,
  DomainEvent,
  MemoryEntry,
  Participant,
  Policy,
  Room,
  RoomMessage,
  RoomParticipant,
  RoomRun,
  RoomState,
  RoomTask,
  ToolCall,
} from "./models.js";
import type { AgentRoomCoordinationState } from "./coordination-runtime.js";
import type { RoomMessagePage, RoomMessagePageInput } from "./conversations.js";
import type { RoomEventPage, RoomEventPageInput } from "./event-page.js";

/**
 * Default task context inputs plus the task's dependency, approval and
 * recovery records. Each artifact includes its current version if present.
 */
export type RoomTaskClaimState = Pick<
  RoomState,
  | "participants"
  | "messages"
  | "tasks"
  | "artifacts"
  | "approvals"
  | "policies"
  | "memory"
  | "runs"
>;

export interface RoomRepositoryReader {
  /** Opt-in support: legacy adapters must not silently drop native conversation fields. */
  readonly conversationVersion?: 1;
  getMessage?(
    tenantId: AgentPlatID,
    roomId: AgentPlatID,
    messageId: AgentPlatID,
  ): Promise<RoomMessage | undefined>;
  listMessages?(
    tenantId: AgentPlatID,
    roomId: AgentPlatID,
    input?: RoomMessagePageInput,
  ): Promise<RoomMessagePage>;
  getRoom(
    tenantId: AgentPlatID,
    roomId: AgentPlatID,
  ): Promise<Room | undefined>;
  listRooms(tenantId: AgentPlatID): Promise<Room[]>;
  getRoomState(
    tenantId: AgentPlatID,
    roomId: AgentPlatID,
  ): Promise<RoomState | undefined>;
  getParticipant(
    tenantId: AgentPlatID,
    participantId: AgentPlatID,
  ): Promise<Participant | undefined>;
  getTask(
    tenantId: AgentPlatID,
    taskId: AgentPlatID,
  ): Promise<RoomTask | undefined>;
  getArtifact(
    tenantId: AgentPlatID,
    artifactId: AgentPlatID,
  ): Promise<Artifact | undefined>;
  getApproval(
    tenantId: AgentPlatID,
    approvalId: AgentPlatID,
  ): Promise<Approval | undefined>;
  listEvents(
    tenantId: AgentPlatID,
    roomId: AgentPlatID,
  ): Promise<DomainEvent[]>;
  /** Optional ordered page that accepts existing Room event cursors. */
  listEventPage?(
    tenantId: AgentPlatID,
    roomId: AgentPlatID,
    input?: RoomEventPageInput,
  ): Promise<RoomEventPage>;
  /** Optional coordination read used by the repository-backed store adapter. */
  getAgentRoomCoordinationState?(
    tenantId: AgentPlatID,
    roomId: AgentPlatID,
    coordinationId: AgentPlatID,
  ): Promise<AgentRoomCoordinationState | undefined>;
  /** Optional discovery used by continuous coordination workers. */
  listAgentRoomCoordinationStates?(
    tenantId?: AgentPlatID,
  ): Promise<AgentRoomCoordinationState[]>;
}

export interface RoomRepositoryTransaction extends RoomRepositoryReader {
  /**
   * Reads the default context inputs in aggregate order, the task's in-Room
   * dependencies, a matching granted approval, and its first expired running
   * lease (if any). Called after the service reads the Room and task.
   */
  getTaskClaimState?(
    task: RoomTask,
    startedAt: string,
  ): Promise<RoomTaskClaimState>;
  /** Reads a single Room run under the caller's existing transaction. */
  getRoomRun?(
    tenantId: AgentPlatID,
    roomId: AgentPlatID,
    runId: AgentPlatID,
  ): Promise<RoomRun | undefined>;
  insertRoom(room: Room): Promise<void>;
  updateRoom(room: Room): Promise<void>;
  insertParticipant(participant: Participant): Promise<void>;
  addRoomParticipant(link: RoomParticipant): Promise<void>;
  insertMessage(message: RoomMessage): Promise<void>;
  /** Atomic insert-or-read for replayable event bridges; optional for legacy adapters. */
  insertMessageIfAbsent?(message: RoomMessage): Promise<{ message: RoomMessage; inserted: boolean }>;
  insertTask(task: RoomTask): Promise<void>;
  updateTask(task: RoomTask): Promise<void>;
  insertArtifact(artifact: Artifact, version: ArtifactVersion): Promise<void>;
  updateArtifact(artifact: Artifact): Promise<void>;
  insertArtifactVersion(version: ArtifactVersion): Promise<void>;
  insertApproval(approval: Approval): Promise<void>;
  updateApproval(approval: Approval): Promise<void>;
  insertPolicy(policy: Policy): Promise<void>;
  insertMemory(entry: MemoryEntry): Promise<void>;
  insertContextSnapshot(snapshot: ContextSnapshot): Promise<void>;
  insertRun(run: RoomRun): Promise<void>;
  updateRun(run: RoomRun): Promise<void>;
  insertToolCall(call: ToolCall): Promise<void>;
  updateToolCall(call: ToolCall): Promise<void>;
  appendEvent(event: DomainEvent): Promise<void>;
  /** Optional transactional compare-and-set write for automatic coordination. */
  saveAgentRoomCoordinationState?(
    state: AgentRoomCoordinationState,
    expectedRevision: number | null,
  ): Promise<boolean>;
}

export interface RoomRepository extends RoomRepositoryReader {
  transaction<T>(
    tenantId: AgentPlatID,
    work: (transaction: RoomRepositoryTransaction) => Promise<T>,
  ): Promise<T>;
}
