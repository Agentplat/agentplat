import type {
  AgentRoomOperationalEventReader,
  AgentRoomProjectionCheckpointStore,
} from "@agentplat/rooms";
import {
  defaultPostgresSchema,
  normalizePostgresIdentifier,
  quotePostgresIdentifier,
} from "@agentplat/postgres";
import type { Pool } from "pg";
import { PostgresAgentRoomOperationalEventStore } from "./operational-event-store.js";

/** PostgreSQL compare-and-set projector high-water store. */
export class PostgresAgentRoomProjectionCheckpointStore implements AgentRoomProjectionCheckpointStore {
  private readonly table: string;
  private readonly schema: string;
  constructor(
    private readonly pool: Pool,
    options: { schema?: string } = {},
  ) {
    this.schema = quotePostgresIdentifier(
      normalizePostgresIdentifier(
        options.schema ?? defaultPostgresSchema,
        "schema",
      ),
    );
    this.table = `${this.schema}.agent_room_projection_checkpoints`;
  }
  async load(projectionId: string) {
    const result = await this.pool.query<{ sequence: string | number }>(
      `SELECT sequence FROM ${this.table} WHERE projection_id=$1`,
      [projectionId],
    );
    return result.rows[0] ? Number(result.rows[0].sequence) : 0;
  }
  async compareAndSet(input: {
    projectionId: string;
    expectedSequence: number;
    nextSequence: number;
  }) {
    if (input.expectedSequence === 0) {
      const result = await this.pool.query(
        `INSERT INTO ${this.table} (projection_id,sequence) VALUES ($1,$2) ON CONFLICT (projection_id) DO UPDATE SET sequence=EXCLUDED.sequence,updated_at=now() WHERE ${this.table}.sequence=$3`,
        [input.projectionId, input.nextSequence, input.expectedSequence],
      );
      return result.rowCount === 1;
    }
    const result = await this.pool.query(
      `UPDATE ${this.table} SET sequence=$2,updated_at=now() WHERE projection_id=$1 AND sequence=$3`,
      [input.projectionId, input.nextSequence, input.expectedSequence],
    );
    return result.rowCount === 1;
  }

  async discoverPendingScopes(input: {
    reader: AgentRoomOperationalEventReader;
    projectionName: string;
    limit: number;
  }) {
    if (
      !(input.reader instanceof PostgresAgentRoomOperationalEventStore) ||
      !input.reader.usesOperationalStream(this.pool, this.schema)
    )
      return undefined;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtextextended(jsonb_build_object(
           'schema',$1::text,'room_projection',$2::text)::text,0))`,
        [this.schema, input.projectionName],
      );
      // A page takes one position from the same sequence used for new scopes.
      // Older pending scopes keep their position across restarts.
      const result = await client.query<{ tenant_id: string; room_id: string }>(
        `WITH scopes AS (
           SELECT scope.*, 'room-projection-v2:[' || to_json($1::text)::text ||
             ',' || to_json(tenant_id)::text || ',' || to_json(room_id)::text || ']' AS projection_id
           FROM ${this.schema}.agent_room_operational_scopes scope
         ), pending AS MATERIALIZED (
           SELECT scopes.*,
             COALESCE(checkpoint.discovery_sequence, scopes.first_sequence) AS position
           FROM scopes LEFT JOIN ${this.table} checkpoint USING (projection_id)
           WHERE scopes.last_sequence > COALESCE(checkpoint.sequence, 0)
           ORDER BY position, scopes.first_sequence
           LIMIT $2
         ), page AS (
           SELECT nextval('${this.schema}.agent_room_operational_events_sequence_seq') AS position
           WHERE EXISTS (SELECT 1 FROM pending)
         ), scheduled AS (
           INSERT INTO ${this.table} AS checkpoint (projection_id, sequence, discovery_sequence)
           SELECT projection_id, 0, page.position FROM pending CROSS JOIN page
           ON CONFLICT (projection_id) DO UPDATE SET discovery_sequence=EXCLUDED.discovery_sequence
           RETURNING projection_id
         )
         SELECT tenant_id, room_id FROM pending JOIN scheduled USING (projection_id)
         ORDER BY pending.position, first_sequence`,
        [input.projectionName, input.limit],
      );
      await client.query("COMMIT");
      return result.rows.map((row) => ({
        tenantId: row.tenant_id,
        roomId: row.room_id,
      }));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
