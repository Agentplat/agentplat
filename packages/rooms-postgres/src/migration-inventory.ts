import { readFile } from "node:fs/promises";
import type { PostgresMigration } from "@agentplat/postgres";

export const roomMigrationSqlDirectory = new URL(
  "../migrations/",
  import.meta.url,
);

interface FileMigration {
  name: string;
  directory?: string;
  adoptIf?: string;
}

interface MigrationLedger {
  applicationId: string;
  entries: readonly (FileMigration | PostgresMigration)[];
}

export const roomConversationMigrations: readonly PostgresMigration[] = [
  {
    version: 1,
    name: "actor_private_room_conversations_v1",
    up: `CREATE TABLE __AGENTPLAT_SCHEMA__.room_actor_conversations (
    tenant_id text NOT NULL, room_id text NOT NULL, conversation_id text NOT NULL,
    actor_id text NOT NULL CHECK (length(actor_id) > 0), revision integer NOT NULL CHECK (revision >= 0),
    document jsonb NOT NULL,
    PRIMARY KEY (tenant_id, room_id, conversation_id),
    CHECK ((document->>'schemaVersion')::integer = 1),
    CHECK (document->>'tenantId' = tenant_id), CHECK (document->>'roomId' = room_id),
    CHECK (document->>'id' = conversation_id), CHECK (document->>'actorId' = actor_id),
    CHECK ((document->>'revision')::integer = revision)
  ); CREATE INDEX room_actor_conversations_audience ON __AGENTPLAT_SCHEMA__.room_actor_conversations (tenant_id, room_id, actor_id);`,
    down: "DROP TABLE __AGENTPLAT_SCHEMA__.room_actor_conversations;",
    destructiveDown: true,
  },
];

// Main Room migrations run by default. Opt-in capabilities own independent ledgers.
export const roomMigrationLedgers = {
  rooms: {
    applicationId: "@agentplat/rooms-postgres",
    entries: [
      {
        name: "001_agent_rooms",
        adoptIf: `
        SELECT
          to_regclass('__AGENTPLAT_SCHEMA__.rooms') IS NOT NULL
          AND to_regclass('__AGENTPLAT_SCHEMA__.events') IS NOT NULL
          AND to_regclass('__AGENTPLAT_SCHEMA__.artifact_versions') IS NOT NULL
          AND to_regclass('__AGENTPLAT_SCHEMA__.agentplat_schema_migrations') IS NOT NULL
          AS present
      `,
      },
      { name: "002_room_execution_sessions" },
      { name: "003_agent_definition_registry" },
      { name: "004_room_handoffs" },
      { name: "005_room_coordination" },
      { name: "006_human_contributions" },
      { name: "007_knowledge_bundles" },
      { name: "008_room_plans" },
      { name: "009_participant_membership" },
      { name: "010_operational_outbox" },
      { name: "011_projection_checkpoints" },
      { name: "012_approval_expiry_and_event_payload" },
      { name: "013_agent_governance" },
      { name: "014_agent_inceptions" },
      { name: "015_attention_signals" },
      { name: "016_agent_execution" },
      { name: "017_purpose_missions" },
      { name: "018_agent_continuity" },
      { name: "019_room_planner" },
      { name: "020_room_conversations" },
      { name: "021_operational_projection_progress" },
    ],
  },
  "actor-conversations": {
    applicationId: "@agentplat/rooms-postgres/actor-conversations",
    entries: roomConversationMigrations,
  },
  "memory-revisions": {
    applicationId: "@agentplat/room-memory-revisions",
    entries: [{ name: "001_memory_revisions", directory: "memory-revisions" }],
  },
  "planner-operations": {
    applicationId: "@agentplat/planner-operations",
    entries: [
      { name: "001_planner_operations", directory: "planner-operations" },
    ],
  },
  "incremental-evidence": {
    applicationId: "@agentplat/incremental-evidence",
    entries: [
      { name: "001_incremental_evidence", directory: "incremental-evidence" },
    ],
  },
  "room-followup": {
    applicationId: "@agentplat/room-followup",
    entries: [{ name: "001_room_followup", directory: "room-followup" }],
  },
} satisfies Record<string, MigrationLedger>;

export function roomMigrationVersion(
  entry: FileMigration | PostgresMigration,
): number {
  return "version" in entry ? entry.version : Number(entry.name.slice(0, 3));
}

export function roomMigrationFileStem(entry: FileMigration): string {
  return entry.directory ? `${entry.directory}/${entry.name}` : entry.name;
}

export async function loadRoomMigrations(
  ledger: MigrationLedger,
): Promise<PostgresMigration[]> {
  return Promise.all(
    ledger.entries.map(async (entry) => {
      if ("up" in entry) return entry;
      const stem = roomMigrationFileStem(entry);
      const [up, down] = await Promise.all([
        readFile(new URL(`${stem}.up.sql`, roomMigrationSqlDirectory), "utf8"),
        readFile(
          new URL(`${stem}.down.sql`, roomMigrationSqlDirectory),
          "utf8",
        ),
      ]);
      return {
        name: entry.name,
        version: roomMigrationVersion(entry),
        up,
        down,
        destructiveDown: true,
        adoptIf: entry.adoptIf,
      };
    }),
  );
}
