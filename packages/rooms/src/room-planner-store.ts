import type {
  RoomPlannerScope,
  RoomPlannerState,
  RoomPlannerStore,
} from "./room-planner-contracts.js";

export class InMemoryRoomPlannerStore implements RoomPlannerStore {
  private states = new Map<string, RoomPlannerState>();
  private key(s: RoomPlannerScope) {
    return JSON.stringify([s.tenantId, s.roomId]);
  }
  async load(scope: RoomPlannerScope) {
    const s = this.states.get(this.key(scope));
    return s && structuredClone(s);
  }
  async compareAndSet(expected: number | null, state: RoomPlannerState) {
    const old = this.states.get(this.key(state));
    if (
      (old?.revision ?? null) !== expected ||
      state.revision !== (expected === null ? 0 : expected + 1)
    )
      return false;
    this.states.set(this.key(state), structuredClone(state));
    return true;
  }
  async list() {
    return [...this.states.values()].map(({ tenantId, roomId }) => ({
      tenantId,
      roomId,
    }));
  }
}
