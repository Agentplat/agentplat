import type { MorphogenesisScopeV1 } from "@agentplat/collective-runtime/morphogenesis";
import type { CreateArtifactInput, Room } from "@agentplat/rooms";
import type { MorphogenesisRoomArtifactProjectionV1 } from "./morphogenesis.js";

export function strategyRoomArtifact(
  room: Room,
  id: string,
  type: string,
  title: string,
  subjectDigest: `sha256:${string}`,
  content: CreateArtifactInput["content"],
  createdBy?: string,
): MorphogenesisRoomArtifactProjectionV1 {
  return freeze({
    schemaVersion: 1,
    kind: "room.artifact",
    tenantId: room.tenantId,
    roomId: room.id,
    idempotencyKey: id,
    input: {
      id,
      type,
      title,
      content,
      contentType: "application/json",
      authors: createdBy ? [createdBy] : [],
      provenance: {
        sourceMessageIds: [],
        sourceArtifactIds: [],
        sourceMemoryIds: [],
      },
      assumptions: [],
      risks: ["authority-remains-external"],
      ...(createdBy ? { createdBy } : {}),
      metadata: {
        morphogenesisStrategySchemaVersion: type.startsWith(
          "agent-morphogenesis-constitutional-",
        )
          ? 8
          : type.startsWith("agent-morphogenesis-organizational-")
            ? 7
            : type.startsWith("agent-morphogenesis-agent-genesis-")
              ? 6
              : type.startsWith("agent-morphogenesis-synthesis-")
                ? 5
                : 3,
        subjectDigest,
        advisoryOnly: true,
      },
    },
  });
}

export function assertAdvancedRoomScope(
  room: Room,
  scope: MorphogenesisScopeV1,
) {
  if (
    room.status !== "active" ||
    room.tenantId !== scope.tenantId ||
    room.id !== scope.roomId
  )
    fail("advanced Morphogenesis projection requires an active matching Room");
}

export function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.getOwnPropertyNames(value))
      freeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

export function fail(message: string): never {
  throw new TypeError(message);
}
