import { AgentPlatError } from "@agentplat/core";
import { validateConversationReference } from "./conversations.js";
import type {
  RoomPlannerEvent,
  RoomPlannerProposal,
} from "./room-planner-contracts.js";

export function fail(message: string): never {
  throw new AgentPlatError("VALIDATION_ERROR", message);
}
export function integer(n: number, positive = false) {
  if (!Number.isSafeInteger(n) || n < (positive ? 1 : 0))
    fail("Expected bounded integer");
}
export function text(s: string) {
  if (
    typeof s !== "string" ||
    !s.trim() ||
    s.length > 32_000 ||
    /[\uD800-\uDFFF]/u.test(s)
  )
    fail("Expected bounded nonempty text");
}

export function validateRoomPlannerEvent(id: string, event: RoomPlannerEvent) {
  if (event.id !== id) fail("Event identity mismatch");
  if (event.initiativeId !== undefined)
    fail("Initiative authority cannot be supplied in an event");
  text(event.id);
  text(event.actorId);
  text(event.content);
  if (
    ![
      "message",
      "result",
      "specialist",
      "resume",
      "external",
      "timer",
    ].includes(event.kind)
  )
    fail("Invalid Planner event kind");
  validateConversationReference(event);
  if (event.messageId !== undefined) text(event.messageId);
  if (event.kind === "message" && event.threadId && !event.messageId)
    fail("Threaded messages require a persisted messageId");
  if (event.targetParticipantIds !== undefined) {
    if (
      !Array.isArray(event.targetParticipantIds) ||
      (event.kind !== "message" && event.targetParticipantIds.length > 0) ||
      event.targetParticipantIds.length > 16 ||
      new Set(event.targetParticipantIds).size !==
        event.targetParticipantIds.length
    )
      fail("Only owner messages can directly address participants");
    event.targetParticipantIds.forEach(text);
  }
  if (["external", "timer"].includes(event.kind) && !event.provenance)
    fail("External and timer events require provenance");
  if (event.provenance) {
    text(event.provenance.source);
    text(event.provenance.eventId);
    if (
      typeof event.provenance.occurredAt !== "string" ||
      !Number.isFinite(Date.parse(event.provenance.occurredAt))
    )
      fail("Invalid event occurrence time");
  }
}

/** Validate model data before any authoritative projection. */
export function validateRoomPlannerProposal(
  value: unknown,
): asserts value is RoomPlannerProposal {
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail("Invalid proposal");
  const p = value as RoomPlannerProposal;
  text(p.content);
  const keys =
    p.kind === "plan"
      ? [
          "kind",
          "objectiveId",
          "expectedObjectiveRevision",
          "title",
          "criteria",
          "constraints",
          "tasks",
          "content",
        ]
      : p.kind === "complete"
        ? ["kind", "objectiveId", "expectedObjectiveRevision", "content"]
        : ["kind", "content", "objectiveId"];
  if (Object.keys(value).some((key) => !keys.includes(key)))
    fail("Unknown proposal fields");
  if (p.objectiveId !== undefined) text(p.objectiveId);
  if (
    !["respond", "clarify", "wait", "suggest", "plan", "complete"].includes(
      p.kind,
    )
  )
    fail("Invalid proposal kind");
  if (p.kind === "complete") {
    text(p.objectiveId);
    integer(p.expectedObjectiveRevision);
  }
  if (p.kind !== "plan") return;
  text(p.objectiveId);
  text(p.title);
  if (p.expectedObjectiveRevision !== null)
    integer(p.expectedObjectiveRevision);
  if (
    !Array.isArray(p.criteria) ||
    !p.criteria.length ||
    p.criteria.length > 32
  )
    fail("Expected bounded success criteria");
  const criteria = new Set<string>();
  for (const c of p.criteria) {
    text(c.id);
    text(c.description);
    if (criteria.has(c.id)) fail("Duplicate criterion");
    criteria.add(c.id);
  }
  if (!Array.isArray(p.constraints) || p.constraints.length > 32)
    fail("Invalid constraints");
  p.constraints.forEach(text);
  if (!Array.isArray(p.tasks) || !p.tasks.length || p.tasks.length > 32)
    fail("Expected bounded tasks");
  const ids = new Set<string>();
  for (const t of p.tasks) {
    text(t.id);
    text(t.participantId);
    text(t.instruction);
    text(t.expectedOutput);
    if (
      ids.has(t.id) ||
      !["read", "draft"].includes(t.actionLevel) ||
      !Array.isArray(t.dependencies) ||
      !t.dependencies.every((id) => ids.has(id))
    )
      fail("Invalid task graph");
    ids.add(t.id);
  }
}
