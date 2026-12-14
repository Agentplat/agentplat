#!/usr/bin/env node
import { createPostgresPool } from './pool.js';
import {
  getMigrationStatus,
  rollbackMigrations,
  runMigrations,
} from './migrations.js';
import {
  checkRoomPostgresMigrationReadiness,
  isRoomMigrationCapability,
  optionalRoomMigrationCapabilities,
} from './migration-readiness.js';

const direction = process.argv[2] ?? 'up';
const args = process.argv.slice(3);
const capabilities = args.filter(isRoomMigrationCapability);
if (
  !['up', 'down', 'status', 'check'].includes(direction) ||
  (direction === 'check' && args.length !== capabilities.length)
) {
  console.error(
    'Usage: rooms-postgres migration [up|down|status|check [capability ...]]'
  );
  console.error(`Capabilities: ${optionalRoomMigrationCapabilities.join(', ')}`);
  process.exitCode = 2;
} else {
  const pool = createPostgresPool();
  try {
    if (direction === 'up') {
      const status = await runMigrations(pool, {
        schema: process.env.AGENTPLAT_DB_SCHEMA,
        createSchema: process.env.AGENTPLAT_DB_CREATE_SCHEMA === 'true',
      });
      console.log(
        `Agent Room PostgreSQL schema is at version ${status.currentVersion}.`
      );
    } else if (direction === 'down') {
      const status = await rollbackMigrations(pool, {
        schema: process.env.AGENTPLAT_DB_SCHEMA,
        expectedCurrentVersion: Number(
          process.env.AGENTPLAT_MIGRATE_DOWN_VERSION
        ),
        confirm: process.env.AGENTPLAT_MIGRATE_DOWN_CONFIRM ?? '',
        allowDataLoss: process.env.AGENTPLAT_ALLOW_DATA_LOSS === 'true',
      });
      console.log(
        `Agent Room PostgreSQL schema is at version ${status.currentVersion}.`
      );
    } else if (direction === 'check') {
      const status = await checkRoomPostgresMigrationReadiness(pool, {
        schema: process.env.AGENTPLAT_DB_SCHEMA,
        capabilities,
      });
      console.log(JSON.stringify(status));
      if (!status.ready) process.exitCode = 1;
    } else {
      const status = await getMigrationStatus(pool, {
        schema: process.env.AGENTPLAT_DB_SCHEMA,
      });
      console.log(JSON.stringify(status));
    }
  } finally {
    await pool.end();
  }
}
