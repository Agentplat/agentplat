import type { ISODateTime, JsonObject } from "@agentplat/core";

/** Tenant-scoped identity of an operational event stream. */
export interface AgentRoomOperationalScope {
  tenantId: string;
  roomId: string;
}

/** One ordered transition emitted transactionally from Room-scoped state. */
export interface AgentRoomOperationalEvent extends AgentRoomOperationalScope {
  sequence: number;
  source: string;
  sourceId: string;
  sourceRevision?: number;
  eventType: string;
  payload: JsonObject;
  occurredAt: ISODateTime;
}

/** Reads ordered operational transitions without granting domain authority. */
export interface AgentRoomOperationalEventReader {
  /**
   * Returns a committed prefix of the remaining scope stream in ascending order.
   * Once returned, a sequence fences off future visibility of lower sequences
   * in that scope. Numeric gaps are valid.
   */
  listAfter(
    input: AgentRoomOperationalScope & {
      afterSequence: number;
      limit: number;
    },
  ): Promise<AgentRoomOperationalEvent[]>;
  listScopes?(limit?: number): Promise<AgentRoomOperationalScope[]>;
}
