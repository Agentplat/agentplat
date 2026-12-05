import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  defaultPostgresSchema,
  getPostgresMigrationStatus,
  postgresRollbackConfirmation,
  rollbackPostgresMigration,
  runPostgresMigrations,
  type PostgresMigrationStatus,
} from "@agentplat/postgres";
import type { Pool } from "pg";

const applicationId = "@agentplat/autonomy-postgres";
const migrationName = "001_progressive_autonomy";

export const migrationDirectory = fileURLToPath(
  new URL("../migrations/", import.meta.url),
);

export interface AutonomyPostgresMigrationOptionsV1 {
  readonly schema?: string;
  readonly createSchema?: boolean;
}

async function migrations() {
  const [up, down] = await Promise.all([
    readFile(
      new URL(`../migrations/${migrationName}.up.sql`, import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(`../migrations/${migrationName}.down.sql`, import.meta.url),
      "utf8",
    ),
  ]);
  return [
    {
      version: 1,
      name: migrationName,
      up,
      down,
      destructiveDown: true,
      adoptIf: `
        SELECT
          to_regclass('__AGENTPLAT_SCHEMA__.autonomy_policies') IS NOT NULL
          AND to_regclass('__AGENTPLAT_SCHEMA__.autonomy_states') IS NOT NULL
          AND to_regclass('__AGENTPLAT_SCHEMA__.autonomy_decisions') IS NOT NULL
          AS present
      `,
    },
  ] as const;
}

export async function runMigrations(
  pool: Pool,
  options: AutonomyPostgresMigrationOptionsV1 = {},
): Promise<PostgresMigrationStatus> {
  return runPostgresMigrations(pool, {
    applicationId,
    schema: options.schema,
    createSchema: options.createSchema,
    migrations: await migrations(),
  });
}

export async function getMigrationStatus(
  pool: Pool,
  options: AutonomyPostgresMigrationOptionsV1 = {},
): Promise<PostgresMigrationStatus> {
  return getPostgresMigrationStatus(pool, {
    applicationId,
    schema: options.schema,
    migrations: await migrations(),
  });
}

export function rollbackConfirmation(
  schema = defaultPostgresSchema,
  version = 1,
): string {
  return postgresRollbackConfirmation(applicationId, schema, version);
}

export async function rollbackMigrations(
  pool: Pool,
  input: AutonomyPostgresMigrationOptionsV1 & {
    readonly expectedCurrentVersion: number;
    readonly confirm: string;
    readonly allowDataLoss?: boolean;
    readonly verifiedBackup?: boolean;
  },
): Promise<PostgresMigrationStatus> {
  if (input.verifiedBackup !== true)
    throw new TypeError(
      "Autonomy rollback requires a verified external backup",
    );
  return rollbackPostgresMigration(pool, {
    applicationId,
    schema: input.schema,
    migrations: await migrations(),
    expectedCurrentVersion: input.expectedCurrentVersion,
    confirm: input.confirm,
    allowDataLoss: input.allowDataLoss,
  });
}

/** Opt-in ledger for standing permissions. */
export async function runStandingPermissionMigrationsV1(
  pool: Pool,
  options: AutonomyPostgresMigrationOptionsV1 = {},
): Promise<PostgresMigrationStatus> {
  const name = "001_standing_permissions";
  const [up, down] = await Promise.all([
    readFile(new URL(`../migrations/${name}.up.sql`, import.meta.url), "utf8"),
    readFile(
      new URL(`../migrations/${name}.down.sql`, import.meta.url),
      "utf8",
    ),
  ]);
  return runPostgresMigrations(pool, {
    applicationId: "@agentplat/autonomy-postgres/standing-permissions",
    schema: options.schema,
    createSchema: options.createSchema,
    migrations: [{ version: 1, name, up, down, destructiveDown: true }],
  });
}
