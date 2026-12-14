import {
  getPostgresMigrationStatus,
  type PostgresMigrationStatus,
} from "@agentplat/postgres";
import type { Pool } from "pg";
import {
  loadRoomMigrations,
  roomMigrationLedgers,
} from "./migration-inventory.js";

/** Opt-in PostgreSQL capabilities with migration ledgers independent of Rooms. */
export type RoomPostgresMigrationCapability = Exclude<
  keyof typeof roomMigrationLedgers,
  "rooms"
>;

export const optionalRoomMigrationCapabilities = Object.keys(
  roomMigrationLedgers,
).filter((key): key is RoomPostgresMigrationCapability => key !== "rooms");

export function isRoomMigrationCapability(
  value: string,
): value is RoomPostgresMigrationCapability {
  return optionalRoomMigrationCapabilities.some(
    (capability) => capability === value,
  );
}

/** Verified migration status for Rooms and each requested optional capability. */
export interface RoomPostgresMigrationReadiness {
  /** True when every selected ledger is at the packaged version. */
  ready: boolean;
  rooms: PostgresMigrationStatus;
  capabilities: Partial<
    Record<RoomPostgresMigrationCapability, PostgresMigrationStatus>
  >;
}

/**
 * Read migration status before starting workers. A missing ledger reports
 * version zero and pending migrations. Unknown capabilities and ledger drift
 * reject the check. Use the same schema and coordinated packages as the workers.
 */
export async function checkRoomPostgresMigrationReadiness(
  pool: Pool,
  options: {
    schema?: string;
    capabilities?: readonly RoomPostgresMigrationCapability[];
  } = {},
): Promise<RoomPostgresMigrationReadiness> {
  const requested = new Set(options.capabilities);
  for (const capability of requested) {
    if (!isRoomMigrationCapability(capability)) {
      throw new TypeError(
        `Unknown Room PostgreSQL migration capability: ${capability}`,
      );
    }
  }

  const rooms = await readStatus("rooms");
  const capabilities: RoomPostgresMigrationReadiness["capabilities"] = {};
  for (const capability of requested) {
    capabilities[capability] = await readStatus(capability);
  }
  return {
    ready: [rooms, ...Object.values(capabilities)].every(
      ({ pendingVersions }) => pendingVersions.length === 0,
    ),
    rooms,
    capabilities,
  };

  async function readStatus(key: "rooms" | RoomPostgresMigrationCapability) {
    const ledger = roomMigrationLedgers[key];
    try {
      return await getPostgresMigrationStatus(pool, {
        schema: options.schema,
        applicationId: ledger.applicationId,
        migrations: await loadRoomMigrations(ledger),
      });
    } catch (cause) {
      throw new Error(
        `Could not verify ${ledger.applicationId} migrations: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
      );
    }
  }
}
