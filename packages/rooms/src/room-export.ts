import type { Room, RoomStatus } from "./models.js";

type RoomStateV1 = "active" | "paused" | "closed";

const stateByStatus = {
  active: "active",
  paused: "paused",
  completed: "closed",
  archived: "closed",
} satisfies Record<RoomStatus, RoomStateV1>;

/**
 * Projects a Room onto the V1 schema. The original SDK status and fields are
 * retained as extension properties, including the two distinct closed statuses.
 */
export function exportRoomV1<T extends Room>(
  room: T,
): Omit<T, "state"> & { state: RoomStateV1 } {
  return { ...room, state: stateByStatus[room.status] };
}
