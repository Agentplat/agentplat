import {
  type StandingPermissionScopeV1,
  type StandingPermissionStateV1,
  type StandingPermissionStoreV1,
  sha256HexAutonomyV1,
} from "@agentplat/autonomy";
import {
  defaultPostgresSchema,
  normalizePostgresIdentifier,
  quotePostgresIdentifier,
} from "@agentplat/postgres";
import type { Pool } from "pg";

const encoder = new TextEncoder();
const empty: StandingPermissionStateV1 = {
  lastMutationAtMs: 0,
  records: [],
  audits: [],
};

/** Store a scope's grants and audit in the same row lock as usage claims. */
export class PostgresStandingPermissionStoreV1 implements StandingPermissionStoreV1 {
  private readonly table: string;

  constructor(
    private readonly pool: Pool,
    options: { readonly schema?: string } = {},
  ) {
    const schema = normalizePostgresIdentifier(
      options.schema ?? defaultPostgresSchema,
      "schema",
    );
    this.table = `${quotePostgresIdentifier(schema)}.autonomy_standing_permissions`;
  }

  async transaction<T>(
    scope: StandingPermissionScopeV1,
    operation: (state: StandingPermissionStateV1) => {
      readonly state: StandingPermissionStateV1;
      readonly result: T;
    },
  ): Promise<T> {
    const key = [scope.tenantId, scope.agentId, scope.ownerId];
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO ${this.table} (tenant_id, agent_id, owner_id, state, state_digest)
         VALUES ($1,$2,$3,$4::jsonb,$5) ON CONFLICT DO NOTHING`,
        [...key, JSON.stringify(empty), checksum(empty)],
      );
      const { rows } = await client.query<{
        state: StandingPermissionStateV1;
        state_digest: string;
      }>(
        `SELECT state, state_digest FROM ${this.table}
         WHERE tenant_id=$1 AND agent_id=$2 AND owner_id=$3 FOR UPDATE`,
        key,
      );
      const current = rows[0];
      if (!current || current.state_digest !== checksum(current.state))
        throw new Error("standing_permission_store_corrupt");
      const { state, result } = operation(current.state);
      const nextDigest = checksum(state);
      if (nextDigest !== current.state_digest) {
        await client.query(
          `UPDATE ${this.table} SET state=$4::jsonb, state_digest=$5
           WHERE tenant_id=$1 AND agent_id=$2 AND owner_id=$3`,
          [...key, JSON.stringify(state), nextDigest],
        );
      }
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

function checksum(state: StandingPermissionStateV1): string {
  // Normalize object order so jsonb serialization preserves the digest.
  const canonical = JSON.stringify(state, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : value,
  );
  return sha256HexAutonomyV1(encoder.encode(canonical));
}
