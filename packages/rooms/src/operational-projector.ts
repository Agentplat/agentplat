import { AgentPlatError } from "@agentplat/core";
import type { AgentRoomCoordinationStore } from "./coordination-runtime.js";
import type {
  AgentRoomOperationalEventReader,
  AgentRoomOperationalScope,
} from "./operational-events.js";
import type { AgentRoomHandoffCoordinator } from "./room-handoff.js";
import type { AgentRoomPlannerBridge } from "./planner-bridge.js";

/** Durable compare-and-set high-water storage for an idempotent projector. */
export interface AgentRoomProjectionCheckpointStore {
  load(projectionId: string): Promise<number>;
  compareAndSet(input: {
    projectionId: string;
    expectedSequence: number;
    nextSequence: number;
  }): Promise<boolean>;
  /**
   * Durably rotates pending scopes for the named projection. Returns undefined
   * if the store cannot discover scopes for this reader.
   */
  discoverPendingScopes?(input: {
    reader: AgentRoomOperationalEventReader;
    projectionName: string;
    limit: number;
  }): Promise<AgentRoomOperationalScope[] | undefined>;
}

/** Encodes scoped progress without trusting delimiter-based legacy keys. */
export function agentRoomProjectionId(
  projectionName: string,
  scope: AgentRoomOperationalScope,
): string {
  return `room-projection-v2:${JSON.stringify([projectionName, scope.tenantId, scope.roomId])}`;
}

/**
 * Projects one discovery page and reports failures after attempting each scope.
 * The reader's legacy discovery method remains available to custom adapters.
 */
export async function projectAgentRoomScopePage<Result>(input: {
  reader: AgentRoomOperationalEventReader;
  checkpoints: AgentRoomProjectionCheckpointStore;
  projectionName: string;
  limit: number;
  project(scope: AgentRoomOperationalScope): Promise<Result>;
}): Promise<Result[]> {
  const { reader, checkpoints, projectionName, limit, project } = input;
  const scopes =
    (await checkpoints.discoverPendingScopes?.({
      reader,
      projectionName,
      limit,
    })) ?? (await reader.listScopes?.(limit));
  if (!scopes)
    throw new AgentPlatError(
      "ADAPTER_ERROR",
      "Operational event reader does not support scope discovery",
    );
  const results: Result[] = [];
  const failures: Error[] = [];
  for (const scope of scopes) {
    try {
      results.push(await project(scope));
    } catch (error) {
      failures.push(
        new Error(
          `Room projection failed for ${agentRoomProjectionId(projectionName, scope)}`,
          { cause: error },
        ),
      );
    }
  }
  if (failures.length > 0)
    throw new AggregateError(failures, "Room projection page failed");
  return results;
}

/** Test-oriented in-memory projection checkpoint store. */
export class InMemoryAgentRoomProjectionCheckpointStore implements AgentRoomProjectionCheckpointStore {
  private readonly sequences = new Map<string, number>();
  async load(projectionId: string) {
    return this.sequences.get(projectionId) ?? 0;
  }
  async compareAndSet(input: {
    projectionId: string;
    expectedSequence: number;
    nextSequence: number;
  }) {
    if (
      (this.sequences.get(input.projectionId) ?? 0) !== input.expectedSequence
    )
      return false;
    this.sequences.set(input.projectionId, input.nextSequence);
    return true;
  }
}

/** Projects transactional operational events into durable coordination work. */
export class AgentRoomOperationalEventProjector {
  constructor(
    private readonly events: AgentRoomOperationalEventReader,
    private readonly checkpoints: AgentRoomProjectionCheckpointStore,
    private readonly coordination: AgentRoomCoordinationStore,
    private readonly handoffs: Pick<AgentRoomHandoffCoordinator, "get">,
    private readonly planner?: Pick<
      AgentRoomPlannerBridge,
      "reconcileFromEvent"
    > &
      Partial<Pick<AgentRoomPlannerBridge, "reconcileFromOperationalEvent">>,
  ) {}

  async project(input: {
    tenantId: string;
    roomId: string;
    coordinationId?: string;
    limit?: number;
  }) {
    const projectionId = agentRoomProjectionId(
      "agent-room-coordination",
      input,
    );
    let sequence = await this.checkpoints.load(projectionId);
    const events = await this.events.listAfter({
      tenantId: input.tenantId,
      roomId: input.roomId,
      afterSequence: sequence,
      limit: input.limit ?? 100,
    });
    for (const event of events) {
      if (event.source === "room_handoffs" && event.eventType === "accepted") {
        const handoff = await this.handoffs.get({
          tenantId: input.tenantId,
          roomId: input.roomId,
          handoffId: event.sourceId,
        });
        await this.enqueueHandoff(
          input.tenantId,
          input.roomId,
          input.coordinationId ?? `room:${input.roomId}`,
          handoff.handoffId,
        );
      }
      if (this.planner?.reconcileFromOperationalEvent) {
        await this.planner.reconcileFromOperationalEvent(event);
      } else if (event.source === "events" && this.planner) {
        await this.planner.reconcileFromEvent({
          tenantId: input.tenantId,
          roomId: input.roomId,
          triggerEventId: event.sourceId,
        });
      }
      if (
        !(await this.checkpoints.compareAndSet({
          projectionId,
          expectedSequence: sequence,
          nextSequence: event.sequence,
        }))
      ) {
        throw new AgentPlatError(
          "CONFLICT",
          "Operational event projection checkpoint changed concurrently",
        );
      }
      sequence = event.sequence;
    }
    return { projected: events.length, sequence };
  }

  async projectAll(limit = 1_000) {
    return projectAgentRoomScopePage({
      reader: this.events,
      checkpoints: this.checkpoints,
      projectionName: "agent-room-coordination",
      limit,
      project: (scope) => this.project(scope),
    });
  }

  private async enqueueHandoff(
    tenantId: string,
    roomId: string,
    coordinationId: string,
    handoffId: string,
  ) {
    const current = await this.coordination.load(
      tenantId,
      roomId,
      coordinationId,
    );
    const itemId = `handoff:${handoffId}`;
    if (current?.items.some((item) => item.itemId === itemId)) return;
    const now = new Date().toISOString();
    const item = {
      itemId,
      kind: "handoff" as const,
      referenceId: handoffId,
      status: "pending" as const,
      operationId: `${coordinationId}:handoff:${itemId}`,
      attempts: 0,
      runIds: [],
    };
    const next = current
      ? {
          ...current,
          revision: current.revision + 1,
          status: "idle" as const,
          items: [...current.items, item],
          updatedAt: now,
        }
      : {
          tenantId,
          roomId,
          coordinationId,
          revision: 0,
          status: "idle" as const,
          items: [item],
          createdAt: now,
          updatedAt: now,
        };
    if (
      !(await this.coordination.compareAndSet({
        expectedRevision: current?.revision ?? null,
        state: next,
      }))
    ) {
      throw new AgentPlatError(
        "CONFLICT",
        "Handoff coordination inbox changed concurrently",
      );
    }
  }
}
