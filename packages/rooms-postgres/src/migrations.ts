import { fileURLToPath } from "node:url";
import {
  defaultPostgresSchema,
  getPostgresMigrationStatus,
  postgresRollbackConfirmation,
  rollbackPostgresMigration,
  runPostgresMigrations,
} from "@agentplat/postgres";
import type {
  PostgresMigrationStatus,
} from "@agentplat/postgres";
import type { Pool } from "pg";

import {
  loadRoomMigrations,
  roomMigrationLedgers,
  roomMigrationSqlDirectory,
  roomMigrationVersion,
} from "./migration-inventory.js";

const ledger = roomMigrationLedgers.rooms;
const { applicationId } = ledger;
const currentMigrationVersion = roomMigrationVersion(ledger.entries.at(-1)!);

/** Filesystem directory containing the packaged ordered SQL migrations. */
export const migrationDirectory = fileURLToPath(roomMigrationSqlDirectory);

/** Schema ownership options shared by Agent Room migration operations. */
export interface RoomPostgresMigrationOptions {
  schema?: string;
  createSchema?: boolean;
}

/** Applies every pending Agent Room migration under an advisory lock. */
export async function runMigrations(
  pool: Pool,
  options: RoomPostgresMigrationOptions = {},
): Promise<PostgresMigrationStatus> {
  return runPostgresMigrations(pool, {
    applicationId,
    schema: options.schema,
    createSchema: options.createSchema,
    migrations: await loadRoomMigrations(ledger),
  });
}

/** Reads and verifies the current Agent Room migration head and checksums. */
export async function getMigrationStatus(
  pool: Pool,
  options: RoomPostgresMigrationOptions = {},
): Promise<PostgresMigrationStatus> {
  return getPostgresMigrationStatus(pool, {
    applicationId,
    schema: options.schema,
    migrations: await loadRoomMigrations(ledger),
  });
}

/** Returns the exact confirmation required for one destructive rollback. */
export function rollbackConfirmation(
  schema = defaultPostgresSchema,
  version = currentMigrationVersion,
): string {
  return postgresRollbackConfirmation(applicationId, schema, version);
}

/** Roll back one version only after explicit version and data-loss confirmation. */
export async function rollbackMigrations(
  pool: Pool,
  options: RoomPostgresMigrationOptions & {
    expectedCurrentVersion: number;
    confirm: string;
    allowDataLoss?: boolean;
  },
): Promise<PostgresMigrationStatus> {
  return rollbackPostgresMigration(pool, {
    applicationId,
    schema: options.schema,
    createSchema: false,
    migrations: await loadRoomMigrations(ledger),
    expectedCurrentVersion: options.expectedCurrentVersion,
    confirm: options.confirm,
    allowDataLoss: options.allowDataLoss,
  });
}
