import { canonicalPlannerJson } from "./planner-json.js";
import { AgentPlatError } from "@agentplat/core";
import type { JsonObject } from "@agentplat/core";
import type { HumanContributionCoordinator } from "./human-contribution.js";
import type {
  AgentRoomHandoffCoordinator,
  ProposeRoomHandoffInput,
} from "./room-handoff.js";
import type { RoomService } from "./service.js";
import { conversationReference } from "./conversations.js";
import type { AgentRoomOperationalEvent } from "./operational-events.js";

const reconcilablePlanStatuses = new Set([
  "active",
  "waiting_for_human",
  "materializing",
]);

const planProgressEventTargets: ReadonlyMap<string, string> = new Map([
  ["task_created", "taskId"],
  ["task_assigned", "taskId"],
  ["task_run_started", "taskId"],
  ["task_run_completed", "taskId"],
  ["task_run_failed", "taskId"],
  ["approval_requested", "approvalId"],
  ["approval_granted", "approvalId"],
  ["approval_rejected", "approvalId"],
  ["approval_needs_revision", "approvalId"],
  ["approval_expired", "approvalId"],
]);

/** One typed, dependency-aware step in an AgentPlat Agent Room plan. */
export type AgentRoomPlanStep =
  | {
      stepId: string;
      kind: "agent_task";
      participantId: string;
      instruction: string;
      expectedOutput: string;
      expectedArtifactKind: string;
      dependencies?: string[];
      actionLevel?: "read" | "draft" | "execute" | "external_write";
      toolIds?: string[];
      threadId?: string;
      replyToMessageId?: string;
    }
  | {
      stepId: string;
      kind: "human_contribution";
      requestedByParticipantId: string;
      assignedParticipantId?: string;
      instruction: string;
      expectedOutput: string;
      dependencies?: string[];
      blocking?: boolean;
    }
  | {
      stepId: string;
      kind: "approval";
      targetType: "room" | "task" | "artifact" | "action";
      targetStepId?: string;
      targetId?: string;
      action?: string;
      requestedBy?: string;
      dependencies?: string[];
    }
  | ({ stepId: string; kind: "handoff"; dependencies?: string[] } & Omit<
      ProposeRoomHandoffInput,
      "tenantId" | "roomId" | "handoffId"
    >);

/** Revisioned plan projection with materialized identities and step progress. */
export interface AgentRoomPlan {
  tenantId: string;
  roomId: string;
  planId: string;
  planVersion: number;
  predecessorPlanId?: string;
  /** Stable objective namespace for reusable task identities across plan versions. */
  taskIdentityPrefix?: string;
  replanTrigger?: { eventId: string; eventType: string };
  objective: string;
  steps: AgentRoomPlanStep[];
  status:
    | "draft"
    | "materializing"
    | "active"
    | "waiting_for_human"
    | "completed"
    | "failed";
  revision: number;
  materialized: Record<string, string>;
  stepStatuses: Record<
    string,
    "pending" | "active" | "waiting_for_human" | "completed" | "failed"
  >;
  createdAt: string;
  updatedAt: string;
}

/** Compare-and-set persistence and Room-scoped discovery for plans. */
export interface AgentRoomPlanStore {
  load(
    tenantId: string,
    roomId: string,
    planId: string,
  ): Promise<AgentRoomPlan | undefined>;
  list(tenantId: string, roomId: string): Promise<AgentRoomPlan[]>;
  /** Lists reconcilable plans with a materialized reference to the target. */
  listAffected?(
    tenantId: string,
    roomId: string,
    targetId: string,
  ): Promise<AgentRoomPlan[]>;
  compareAndSet(input: {
    expectedRevision: number | null;
    state: AgentRoomPlan;
  }): Promise<boolean>;
}

/** Test-oriented in-memory Agent Room plan store. */
export class InMemoryAgentRoomPlanStore implements AgentRoomPlanStore {
  private readonly states = new Map<string, AgentRoomPlan>();
  async load(tenantId: string, roomId: string, planId: string) {
    const state = this.states.get(`${tenantId}\u0000${roomId}\u0000${planId}`);
    return state ? structuredClone(state) : undefined;
  }
  async list(tenantId: string, roomId: string) {
    return [...this.states.values()]
      .filter((state) => state.tenantId === tenantId && state.roomId === roomId)
      .map((state) => structuredClone(state));
  }
  async listAffected(tenantId: string, roomId: string, targetId: string) {
    return [...this.states.values()]
      .filter(
        (state) =>
          state.tenantId === tenantId &&
          state.roomId === roomId &&
          reconcilablePlanStatuses.has(state.status) &&
          Object.values(state.materialized).includes(targetId),
      )
      .map((state) => structuredClone(state));
  }
  async compareAndSet(input: {
    expectedRevision: number | null;
    state: AgentRoomPlan;
  }) {
    const key = `${input.state.tenantId}\u0000${input.state.roomId}\u0000${input.state.planId}`;
    const current = this.states.get(key);
    if (input.expectedRevision === null) {
      if (current || input.state.revision !== 0) return false;
    } else if (
      !current ||
      current.revision !== input.expectedRevision ||
      input.state.revision !== input.expectedRevision + 1
    ) {
      return false;
    }
    this.states.set(key, structuredClone(input.state));
    return true;
  }
}

/**
 * Progressively materializes dependency-complete plan steps into governed Room
 * tasks, contributions, approvals and Handoffs.
 */
export class AgentRoomPlannerBridge {
  private readonly clock: () => Date;
  constructor(
    private readonly store: AgentRoomPlanStore,
    private readonly rooms: Pick<
      RoomService,
      "getRoomState" | "createTask" | "requestApproval"
    >,
    private readonly contributions: HumanContributionCoordinator,
    private readonly handoffs: AgentRoomHandoffCoordinator,
    options: { clock?: () => Date } = {},
  ) {
    this.clock = options.clock ?? (() => new Date());
  }

  async create(input: {
    tenantId: string;
    roomId: string;
    planId: string;
    planVersion?: number;
    predecessorPlanId?: string;
    taskIdentityPrefix?: string;
    replanTrigger?: { eventId: string; eventType: string };
    objective: string;
    steps: AgentRoomPlanStep[];
  }) {
    validateSteps(input.steps);
    if (
      input.taskIdentityPrefix !== undefined &&
      (typeof input.taskIdentityPrefix !== "string" ||
        !input.taskIdentityPrefix.trim() ||
        input.taskIdentityPrefix.length > 512)
    )
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Task identity prefix must be bounded nonempty text",
      );
    if (input.predecessorPlanId) {
      const predecessor = await this.get({
        tenantId: input.tenantId,
        roomId: input.roomId,
        planId: input.predecessorPlanId,
      });
      if ((input.planVersion ?? 1) !== predecessor.planVersion + 1) {
        throw new AgentPlatError(
          "CONFLICT",
          "Replan version does not extend its predecessor",
        );
      }
    }
    const now = this.clock().toISOString();
    const state: AgentRoomPlan = {
      ...input,
      planVersion: input.planVersion ?? 1,
      status: "draft",
      revision: 0,
      materialized: {},
      stepStatuses: Object.fromEntries(
        input.steps.map((step) => [step.stepId, "pending" as const]),
      ),
      createdAt: now,
      updatedAt: now,
    };
    if (!(await this.store.compareAndSet({ expectedRevision: null, state }))) {
      const existing = await this.get(input);
      const definition = (plan: AgentRoomPlan) => ({
        steps: plan.steps,
        objective: plan.objective,
        planVersion: plan.planVersion,
        predecessorPlanId: plan.predecessorPlanId,
        taskIdentityPrefix: plan.taskIdentityPrefix,
        replanTrigger: plan.replanTrigger,
      });
      if (
        canonicalPlannerJson(definition(existing)) ===
        canonicalPlannerJson(definition(state))
      )
        return existing;
      throw new AgentPlatError("CONFLICT", "Agent Room plan already exists");
    }
    return structuredClone(state);
  }

  async materialize(input: {
    tenantId: string;
    roomId: string;
    planId: string;
    expectedRevision: number;
  }) {
    let current = await this.get(input);
    if (current.revision !== input.expectedRevision) conflict();
    if (current.status === "completed" || current.status === "failed")
      return current;
    current = await this.save(current, "materializing");
    const room = await this.rooms.getRoomState(input.tenantId, input.roomId);
    const materialized = { ...current.materialized };
    for (const step of current.steps) {
      if (materialized[step.stepId]) continue;
      if (
        !(step.dependencies ?? []).every(
          (dependency) => current.stepStatuses[dependency] === "completed",
        )
      )
        continue;
      const id = `plan:${current.taskIdentityPrefix ?? current.planId}:${current.taskIdentityPrefix ? encodeURIComponent(step.stepId) : step.stepId}`;
      if (step.kind === "agent_task") {
        const existing = room.tasks.find((task) => task.id === id);
        if (
          existing &&
          current.taskIdentityPrefix &&
          (existing.assignedParticipantId !== step.participantId ||
            existing.instruction !== step.instruction ||
            existing.expectedOutput !== step.expectedOutput ||
            existing.expectedArtifactKind !== step.expectedArtifactKind ||
            existing.threadId !== step.threadId ||
            existing.replyToMessageId !== step.replyToMessageId ||
            existing.actionLevel !== (step.actionLevel ?? "draft"))
        )
          throw new AgentPlatError(
            "CONFLICT",
            "Reusable plan task has different content or assignment",
          );
        const task =
          existing ??
          (await this.rooms.createTask(input.tenantId, input.roomId, {
            id,
            stepId: id,
            ...conversationReference(step),
            assignedParticipantId: step.participantId,
            instruction: step.instruction,
            expectedOutput: step.expectedOutput,
            expectedArtifactKind: step.expectedArtifactKind,
            dependencies: (step.dependencies ?? [])
              .filter(
                (dependency) =>
                  current.steps.find(
                    (candidate) => candidate.stepId === dependency,
                  )?.kind === "agent_task",
              )
              .map((dependency) => materialized[dependency])
              .filter((value): value is string => Boolean(value)),
            actionLevel: step.actionLevel,
            toolIds: step.toolIds,
            metadata: { planId: current.planId, planStepId: step.stepId },
          }));
        materialized[step.stepId] = task.id;
        if (task.status === "completed")
          current.stepStatuses[step.stepId] = "completed";
      } else if (step.kind === "human_contribution") {
        const contribution = await this.contributions.request({
          tenantId: input.tenantId,
          roomId: input.roomId,
          contributionId: id,
          requestedByParticipantId: step.requestedByParticipantId,
          assignedParticipantId: step.assignedParticipantId,
          instruction: step.instruction,
          expectedOutput: step.expectedOutput,
          dependencies: (step.dependencies ?? [])
            .filter(
              (dependency) =>
                current.steps.find(
                  (candidate) => candidate.stepId === dependency,
                )?.kind === "human_contribution",
            )
            .map((dependency) => materialized[dependency])
            .filter((value): value is string => Boolean(value)),
          blocking: step.blocking,
        });
        materialized[step.stepId] = contribution.contributionId;
      } else if (step.kind === "approval") {
        const targetId =
          step.targetId ??
          (step.targetStepId ? materialized[step.targetStepId] : undefined);
        if (!targetId)
          throw new AgentPlatError(
            "VALIDATION_ERROR",
            "Approval plan step has no target",
          );
        const existing = room.approvals.find((approval) => approval.id === id);
        const approval =
          existing ??
          (await this.rooms.requestApproval(input.tenantId, input.roomId, {
            id,
            targetType: step.targetType,
            targetId,
            action: step.action,
            requestedBy: step.requestedBy,
          }));
        materialized[step.stepId] = approval.id;
      } else {
        const handoff = await this.handoffs.propose({
          ...step,
          tenantId: input.tenantId,
          roomId: input.roomId,
          handoffId: id,
        });
        materialized[step.stepId] = handoff.handoffId;
      }
      current = await this.save(current, "materializing", materialized);
    }
    const waiting = current.steps.some(
      (step) =>
        Boolean(materialized[step.stepId]) &&
        step.kind === "human_contribution" &&
        (step.blocking ?? true) &&
        current.stepStatuses[step.stepId] !== "completed",
    );
    return this.save(
      current,
      waiting ? "waiting_for_human" : "active",
      materialized,
    );
  }

  async replanFromEvent(input: {
    tenantId: string;
    roomId: string;
    planId: string;
    predecessorPlanId: string;
    triggerEventId: string;
    objective: string;
    steps: AgentRoomPlanStep[];
  }) {
    const predecessor = await this.get({
      tenantId: input.tenantId,
      roomId: input.roomId,
      planId: input.predecessorPlanId,
    });
    const room = await this.rooms.getRoomState(input.tenantId, input.roomId);
    const event = room.events.find(
      (candidate) => candidate.id === input.triggerEventId,
    );
    if (!event) {
      throw new AgentPlatError(
        "NOT_FOUND",
        "Replan trigger event was not found in the Room",
      );
    }
    return this.create({
      tenantId: input.tenantId,
      roomId: input.roomId,
      planId: input.planId,
      planVersion: predecessor.planVersion + 1,
      predecessorPlanId: predecessor.planId,
      replanTrigger: { eventId: event.id, eventType: event.type },
      objective: input.objective,
      steps: input.steps,
    });
  }

  async reconcileFromEvent(input: {
    tenantId: string;
    roomId: string;
    triggerEventId: string;
    planId?: string;
  }) {
    const room = await this.rooms.getRoomState(input.tenantId, input.roomId);
    if (!room.events.some((event) => event.id === input.triggerEventId)) {
      throw new AgentPlatError(
        "NOT_FOUND",
        "Plan progress trigger event was not found",
      );
    }
    const plans = await this.store.list(input.tenantId, input.roomId);
    return this.reconcilePlans(
      room,
      plans.filter(
        (plan) =>
          (!input.planId || plan.planId === input.planId) &&
          reconcilablePlanStatuses.has(plan.status),
      ),
    );
  }

  /** Reconciles only the plans that an operational transition can affect. */
  async reconcileFromOperationalEvent(event: AgentRoomOperationalEvent) {
    const { tenantId, roomId } = event;
    if (event.source === "room_plans" && event.eventType === "materializing") {
      const plan = await this.store.load(tenantId, roomId, event.sourceId);
      if (
        !plan ||
        !reconcilablePlanStatuses.has(plan.status) ||
        (plan.status !== "materializing" && !hasReadyPlanStep(plan))
      )
        return [];
      const room = await this.rooms.getRoomState(tenantId, roomId);
      return this.reconcilePlans(room, [plan]);
    }

    let targetId: unknown;
    if (event.source === "events") {
      const targetField = planProgressEventTargets.get(event.eventType);
      if (!targetField) return [];
      targetId = event.payload[targetField];
      if (typeof targetId !== "string") {
        // The original Room event still identifies historical transitions.
        const room = await this.rooms.getRoomState(tenantId, roomId);
        const original = room.events.find(
          (candidate) => candidate.id === event.sourceId,
        );
        const originalTargetId = original?.payload[targetField];
        if (typeof originalTargetId !== "string") return [];
        return this.reconcilePlans(
          room,
          await this.affectedPlans(tenantId, roomId, originalTargetId),
        );
      }
    } else if (
      event.source === "room_handoffs" ||
      event.source === "human_contributions"
    ) {
      targetId = event.sourceId;
    }
    if (typeof targetId !== "string") return [];
    const plans = await this.affectedPlans(tenantId, roomId, targetId);
    if (plans.length === 0) return [];
    return this.reconcilePlans(
      await this.rooms.getRoomState(tenantId, roomId),
      plans,
    );
  }

  private async affectedPlans(
    tenantId: string,
    roomId: string,
    targetId: string,
  ) {
    if (this.store.listAffected)
      return this.store.listAffected(tenantId, roomId, targetId);
    return (await this.store.list(tenantId, roomId)).filter(
      (plan) =>
        reconcilablePlanStatuses.has(plan.status) &&
        Object.values(plan.materialized).includes(targetId),
    );
  }

  private async reconcilePlans(
    room: Awaited<ReturnType<RoomService["getRoomState"]>>,
    plans: AgentRoomPlan[],
  ) {
    const updated: AgentRoomPlan[] = [];
    for (const plan of plans) {
      const stepStatuses = { ...plan.stepStatuses };
      for (const step of plan.steps) {
        const targetId = plan.materialized[step.stepId];
        if (!targetId) continue;
        if (step.kind === "agent_task") {
          const status = room.tasks.find(
            (task) => task.id === targetId,
          )?.status;
          stepStatuses[step.stepId] =
            status === "completed"
              ? "completed"
              : status === "failed" || status === "canceled"
                ? "failed"
                : "active";
        } else if (step.kind === "human_contribution") {
          const status = (
            await this.contributions.get({
              tenantId: plan.tenantId,
              roomId: plan.roomId,
              contributionId: targetId,
            })
          ).status;
          stepStatuses[step.stepId] =
            status === "completed"
              ? "completed"
              : status === "canceled" || status === "expired"
                ? "failed"
                : "waiting_for_human";
        } else if (step.kind === "approval") {
          const status = room.approvals.find(
            (approval) => approval.id === targetId,
          )?.status;
          stepStatuses[step.stepId] =
            status === "approved"
              ? "completed"
              : status === "rejected"
                ? "failed"
                : "waiting_for_human";
        } else {
          const status = (
            await this.handoffs.get({
              tenantId: plan.tenantId,
              roomId: plan.roomId,
              handoffId: targetId,
            })
          ).status;
          stepStatuses[step.stepId] =
            status === "completed"
              ? "completed"
              : status === "failed" || status === "rejected"
                ? "failed"
                : "active";
        }
      }
      const statuses = Object.values(stepStatuses);
      const status: AgentRoomPlan["status"] = statuses.includes("failed")
        ? "failed"
        : statuses.length === 0 ||
            statuses.every((value) => value === "completed")
          ? "completed"
          : statuses.includes("waiting_for_human")
            ? "waiting_for_human"
            : "active";
      const shouldMaterialize =
        status !== "failed" &&
        status !== "completed" &&
        hasReadyPlanStep({ ...plan, stepStatuses });
      // Keep the durable recovery marker until materialization completes.
      const nextStatus =
        shouldMaterialize && plan.status === "materializing"
          ? "materializing"
          : status;
      const changed =
        plan.status !== nextStatus ||
        Object.entries(stepStatuses).some(
          ([stepId, stepStatus]) => stepStatus !== plan.stepStatuses[stepId],
        );
      const reconciled = changed
        ? await this.save({ ...plan, stepStatuses }, nextStatus)
        : plan;
      updated.push(
        shouldMaterialize
          ? await this.materialize({
              tenantId: plan.tenantId,
              roomId: plan.roomId,
              planId: reconciled.planId,
              expectedRevision: reconciled.revision,
            })
          : reconciled,
      );
    }
    return updated;
  }

  async get(input: { tenantId: string; roomId: string; planId: string }) {
    const state = await this.store.load(
      input.tenantId,
      input.roomId,
      input.planId,
    );
    if (!state)
      throw new AgentPlatError("NOT_FOUND", "Agent Room plan not found");
    return state;
  }

  private async save(
    current: AgentRoomPlan,
    status: AgentRoomPlan["status"],
    materialized = current.materialized,
  ) {
    const next: AgentRoomPlan = {
      ...current,
      revision: current.revision + 1,
      status,
      materialized: { ...materialized },
      updatedAt: this.clock().toISOString(),
    };
    if (
      !(await this.store.compareAndSet({
        expectedRevision: current.revision,
        state: next,
      }))
    )
      conflict();
    return next;
  }
}

function hasReadyPlanStep(plan: AgentRoomPlan): boolean {
  return plan.steps.some(
    (step) =>
      !plan.materialized[step.stepId] &&
      (step.dependencies ?? []).every(
        (dependency) => plan.stepStatuses[dependency] === "completed",
      ),
  );
}

function validateSteps(steps: AgentRoomPlanStep[]) {
  const ids = new Set<string>();
  for (const step of steps) {
    if (!step.stepId.trim() || ids.has(step.stepId)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Plan step IDs must be unique",
      );
    }
    for (const dependency of step.dependencies ?? []) {
      if (!ids.has(dependency)) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "Plan dependencies must reference earlier steps",
        );
      }
    }
    ids.add(step.stepId);
  }
}
function conflict(): never {
  throw new AgentPlatError("CONFLICT", "Agent Room plan revision conflict");
}
