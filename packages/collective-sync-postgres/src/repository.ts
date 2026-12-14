import {
  COLLECTIVE_SYNC_MAX_CANONICAL_BYTES_V1,
  COLLECTIVE_SYNC_MAX_RECORDS_PER_CHUNK_V1,
  createCollectiveSyncFrontierV1,
  validateCollectiveSyncSessionV1,
  validateSignedCollectiveSyncEnvelopeV1,
  verifyCollectiveCatchUpCertificateDigestV1,
  verifyCollectiveSyncRecordV1,
} from "@agentplat/collective-sync";
import type {
  CollectiveCatchUpCertificateV1,
  CollectiveSyncAppendResultV1,
  CollectiveSyncChunkReadV1,
  CollectiveSyncCursorV1,
  CollectiveSyncFrontierV1,
  CollectiveSyncReceiptPayloadV1,
  CollectiveSyncRecordV1,
  CollectiveSyncRepositoryV1,
  CollectiveSyncSessionV1,
  SignedCollectiveSyncEnvelopeV1,
} from "@agentplat/collective-sync";
import { canonicalizeMeshJsonBytes } from "@agentplat/mesh-protocol";
import {
  defaultPostgresSchema,
  normalizePostgresIdentifier,
  quotePostgresIdentifier,
} from "@agentplat/postgres";
import type { Pool, PoolClient } from "pg";

export interface PostgresCollectiveSyncRepositoryOptionsV1 {
  readonly schema?: string;
  readonly tenantId: string;
  readonly meshId: string;
  readonly peerId: string;
  readonly instanceId: string;
  readonly policyDomainId: string;
}

interface HeadRow {
  readonly stream_id: string;
  readonly head_sequence: string | number;
  readonly head_digest: string | null;
}

/** Crash-resumable PostgreSQL repository for one independently hosted peer instance. */
export class PostgresCollectiveSyncRepositoryV1 implements CollectiveSyncRepositoryV1 {
  readonly #prefix: string;
  readonly #scope: readonly [string, string, string, string, string];
  constructor(
    readonly pool: Pool,
    readonly options: PostgresCollectiveSyncRepositoryOptionsV1,
  ) {
    if (
      !pool ||
      !options?.tenantId ||
      !options.meshId ||
      !options.peerId ||
      !options.instanceId ||
      !options.policyDomainId
    )
      throw new TypeError(
        "PostgreSQL collective sync repository scope is required",
      );
    this.#prefix = `${quotePostgresIdentifier(normalizePostgresIdentifier(options.schema ?? defaultPostgresSchema, "schema"))}.`;
    this.#scope = Object.freeze([
      options.tenantId,
      options.meshId,
      options.peerId,
      options.instanceId,
      options.policyDomainId,
    ]);
  }

  async frontier(
    input: Parameters<CollectiveSyncRepositoryV1["frontier"]>[0],
  ): Promise<CollectiveSyncFrontierV1> {
    const result = await this.pool.query<HeadRow>(
      `SELECT stream_id, head_sequence, head_digest
         FROM ${this.#prefix}collective_sync_stream_heads
        WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
          AND instance_id = $4 AND policy_domain_id = $5 AND sync_domain = $6
          AND head_sequence > 0
        ORDER BY stream_id`,
      [...this.#scope, input.syncDomain],
    );
    return createCollectiveSyncFrontierV1({
      tenantId: this.options.tenantId,
      meshId: this.options.meshId,
      policyDomainId: this.options.policyDomainId,
      syncDomain: input.syncDomain,
      membership: input.membership,
      entries: result.rows.map((row) =>
        Object.freeze({
          streamId: row.stream_id,
          sequence: integer(row.head_sequence, "sync_head_sequence"),
          headDigest: row.head_digest,
        }),
      ),
    });
  }

  async append(
    input: Parameters<CollectiveSyncRepositoryV1["append"]>[0],
  ): Promise<CollectiveSyncAppendResultV1> {
    const records: {
      record: CollectiveSyncRecordV1;
      canonicalBytes: number;
    }[] = [];
    for (const candidate of input.records) {
      const record = await verifyCollectiveSyncRecordV1(candidate);
      if (
        !record ||
        record.tenantId !== this.options.tenantId ||
        record.meshId !== this.options.meshId ||
        record.policyDomainId !== this.options.policyDomainId ||
        record.syncDomain !== input.syncDomain
      )
        throw new TypeError("invalid_sync_record_scope");
      const canonical = canonicalizeMeshJsonBytes(record);
      if (!canonical.ok) throw new Error("sync_record_not_canonical");
      records.push({ record, canonicalBytes: canonical.value.byteLength });
    }
    const scope = [...this.#scope, input.syncDomain];
    const streams = [
      ...new Set(records.map(({ record }) => record.streamId)),
    ].sort();
    const outcome = await this.#transaction(async (client) => {
      const heads = new Map<
        string,
        { sequence: number; digest: string | null }
      >();
      for (const streamId of streams) {
        // Insertion can also acquire a lock for a previously unseen stream.
        // Acquire both kinds in the same order before touching any records.
        await client.query(
          `INSERT INTO ${this.#prefix}collective_sync_stream_heads
            (tenant_id, mesh_id, peer_id, instance_id, policy_domain_id,
             sync_domain, stream_id, head_sequence, head_digest)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 0, NULL)
           ON CONFLICT DO NOTHING`,
          [...scope, streamId],
        );
        const result = await client.query<HeadRow>(
          `SELECT stream_id, head_sequence, head_digest
             FROM ${this.#prefix}collective_sync_stream_heads
            WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
              AND instance_id = $4 AND policy_domain_id = $5 AND sync_domain = $6
              AND stream_id = $7
            FOR UPDATE`,
          [...scope, streamId],
        );
        const head = result.rows[0];
        if (!head) throw new Error("sync_head_missing");
        heads.set(streamId, {
          sequence: integer(head.head_sequence, "sync_head_sequence"),
          digest: head.head_digest,
        });
      }
      const known = new Map(
        streams.map((streamId) => [streamId, new Map<number, string>()]),
      );
      const historical = records.filter(
        ({ record }) => record.sequence <= heads.get(record.streamId)!.sequence,
      );
      if (historical.length > 0) {
        const result = await client.query<{
          stream_id: string;
          sequence: string | number;
          record_digest: string;
        }>(
          `SELECT record.stream_id, record.sequence, record.record_digest
             FROM unnest($7::text[], $8::bigint[]) AS requested(stream_id, sequence)
             JOIN ${this.#prefix}collective_sync_records record
               ON record.tenant_id = $1 AND record.mesh_id = $2 AND record.peer_id = $3
              AND record.instance_id = $4 AND record.policy_domain_id = $5
              AND record.sync_domain = $6
              AND record.stream_id = requested.stream_id AND record.sequence = requested.sequence`,
          [
            ...scope,
            historical.map(({ record }) => record.streamId),
            historical.map(({ record }) => record.sequence),
          ],
        );
        for (const row of result.rows)
          known
            .get(row.stream_id)!
            .set(
              integer(row.sequence, "sync_record_sequence"),
              row.record_digest,
            );
      }
      const pending: typeof records = [];
      const duplicate: string[] = [];
      const changed = new Set<string>();
      // Keep the original input order for validation and receipt digests.
      for (const entry of records) {
        const { record } = entry;
        const head = heads.get(record.streamId)!;
        const digests = known.get(record.streamId)!;
        if (record.sequence <= head.sequence) {
          if (digests.get(record.sequence) !== record.recordDigest)
            throw new Error("sync_stream_fork");
          duplicate.push(record.recordDigest);
          continue;
        }
        if (
          record.sequence !== head.sequence + 1 ||
          record.predecessorDigest !== head.digest
        )
          throw new Error("sync_predecessor_missing_or_conflicting");
        head.sequence = record.sequence;
        head.digest = record.recordDigest;
        digests.set(record.sequence, record.recordDigest);
        pending.push(entry);
        changed.add(record.streamId);
      }
      if (pending.length > 0) {
        await client.query(
          `INSERT INTO ${this.#prefix}collective_sync_records
            (tenant_id, mesh_id, peer_id, instance_id, policy_domain_id, sync_domain,
             stream_id, sequence, predecessor_digest, record_digest, record, canonical_bytes)
           SELECT $1, $2, $3, $4, $5, $6, batch.record->>'streamId',
                  (batch.record->>'sequence')::bigint, batch.record->>'predecessorDigest',
                  batch.record->>'recordDigest', batch.record, batch."canonicalBytes"
             FROM jsonb_to_recordset($7::jsonb) AS batch(record jsonb, "canonicalBytes" integer)`,
          [...scope, JSON.stringify(pending)],
        );
        await client.query(
          `UPDATE ${this.#prefix}collective_sync_stream_heads AS head
              SET head_sequence = next.sequence, head_digest = next.digest,
                  updated_at = transaction_timestamp()
             FROM unnest($7::text[], $8::bigint[], $9::text[]) AS next(stream_id, sequence, digest)
            WHERE head.tenant_id = $1 AND head.mesh_id = $2 AND head.peer_id = $3
              AND head.instance_id = $4 AND head.policy_domain_id = $5
              AND head.sync_domain = $6 AND head.stream_id = next.stream_id`,
          [
            ...scope,
            [...changed],
            [...changed].map((stream) => heads.get(stream)!.sequence),
            [...changed].map((stream) => heads.get(stream)!.digest),
          ],
        );
      }
      return {
        accepted: pending.map(({ record }) => record.recordDigest),
        duplicate,
      };
    });
    return Object.freeze({
      acceptedRecordDigests: Object.freeze(outcome.accepted),
      duplicateRecordDigests: Object.freeze(outcome.duplicate),
      frontier: await this.frontier(input),
    });
  }

  async readAfter(
    input: Parameters<CollectiveSyncRepositoryV1["readAfter"]>[0],
  ): Promise<CollectiveSyncChunkReadV1> {
    bounds(input.maximumRecords, input.maximumBytes);
    const conflicts = await this.pool.query<{ stream_id: string }>(
      `WITH cursors AS (
       SELECT * FROM jsonb_to_recordset($7::jsonb)
           AS cursor("streamId" text, sequence bigint, "headDigest" text)
       )
       SELECT cursor."streamId" AS stream_id
         FROM cursors cursor
         LEFT JOIN ${this.#prefix}collective_sync_records record
           ON record.tenant_id = $1 AND record.mesh_id = $2 AND record.peer_id = $3
          AND record.instance_id = $4 AND record.policy_domain_id = $5
          AND record.sync_domain = $6 AND record.stream_id = cursor."streamId"
          AND record.sequence = cursor.sequence
        WHERE cursor.sequence > 0 AND record.record_digest IS DISTINCT FROM cursor."headDigest"
        LIMIT 1`,
      [
        ...this.#scope,
        input.syncDomain,
        JSON.stringify([...input.cursors, ...(input.through ?? [])]),
      ],
    );
    if (conflicts.rows.length > 0) throw new Error("sync_cursor_conflict");
    const result = await this.pool.query<{
      record: unknown;
      candidate_count: number;
    }>(
      `WITH cursors AS (
         SELECT * FROM jsonb_to_recordset($7::jsonb)
           AS cursor("streamId" text, sequence bigint)
       ), limits AS (
         SELECT * FROM jsonb_to_recordset(COALESCE($8::jsonb, '[]'::jsonb))
           AS bound("streamId" text, sequence bigint)
       ), candidates AS MATERIALIZED (
         SELECT record.stream_id, record.sequence, record.canonical_bytes
           FROM ${this.#prefix}collective_sync_records record
           LEFT JOIN cursors cursor ON cursor."streamId" = record.stream_id
           LEFT JOIN limits bound ON bound."streamId" = record.stream_id
          WHERE record.tenant_id = $1 AND record.mesh_id = $2 AND record.peer_id = $3
            AND record.instance_id = $4 AND record.policy_domain_id = $5
            AND record.sync_domain = $6
            AND record.sequence > COALESCE(cursor.sequence, 0)
            AND ($8::jsonb IS NULL OR record.sequence <= bound.sequence)
          ORDER BY record.stream_id, record.sequence
          LIMIT ($9::integer + 1)
       ), sized AS (
         SELECT *,
                row_number() OVER (ORDER BY stream_id, sequence) AS position,
                count(*) OVER ()::integer AS candidate_count,
                sum(COALESCE(canonical_bytes, $10::integer + 1))
                  OVER (ORDER BY stream_id, sequence) AS running_bytes
           FROM candidates
       )
       SELECT record.record, sized.candidate_count
         FROM sized
         JOIN ${this.#prefix}collective_sync_records record
           ON record.tenant_id = $1 AND record.mesh_id = $2 AND record.peer_id = $3
          AND record.instance_id = $4 AND record.policy_domain_id = $5
          AND record.sync_domain = $6 AND record.stream_id = sized.stream_id
          AND record.sequence = sized.sequence
        WHERE sized.position = 1
           OR (sized.position <= $9 AND sized.running_bytes <= $10)
        ORDER BY sized.position`,
      [
        ...this.#scope,
        input.syncDomain,
        JSON.stringify(input.cursors),
        input.through ? JSON.stringify(input.through) : null,
        input.maximumRecords,
        input.maximumBytes,
      ],
    );
    const records: CollectiveSyncRecordV1[] = [];
    let bytes = 0;
    for (const row of result.rows) {
      if (records.length >= input.maximumRecords) break;
      const record = await verifyCollectiveSyncRecordV1(row.record);
      if (!record) throw new Error("sync_record_corrupt");
      const canonical = canonicalizeMeshJsonBytes(record);
      if (!canonical.ok) throw new Error("sync_record_corrupt");
      if (
        records.length > 0 &&
        bytes + canonical.value.byteLength > input.maximumBytes
      )
        break;
      if (canonical.value.byteLength > input.maximumBytes)
        throw new Error("sync_record_exceeds_chunk_limit");
      records.push(record);
      bytes += canonical.value.byteLength;
    }
    const next = new Map(
      input.cursors.map((cursor) => [cursor.streamId, cursor]),
    );
    for (const record of records)
      next.set(
        record.streamId,
        Object.freeze({
          streamId: record.streamId,
          sequence: record.sequence,
          headDigest: record.recordDigest,
        }),
      );
    return Object.freeze({
      records: Object.freeze(records),
      nextCursors: Object.freeze(
        [...next.keys()].sort().map((streamId) => next.get(streamId)!),
      ),
      hasMore: records.length < (result.rows[0]?.candidate_count ?? 0),
    });
  }

  async readRecord(
    input: Parameters<CollectiveSyncRepositoryV1["readRecord"]>[0],
  ): Promise<CollectiveSyncRecordV1 | undefined> {
    if (
      typeof input.syncDomain !== "string" ||
      typeof input.streamId !== "string" ||
      !Number.isSafeInteger(input.sequence) ||
      input.sequence < 1
    )
      throw new TypeError("invalid_sync_record_lookup");
    const result = await this.pool.query<{ record: unknown }>(
      `SELECT record FROM ${this.#prefix}collective_sync_records
        WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
          AND instance_id = $4 AND policy_domain_id = $5
          AND sync_domain = $6 AND stream_id = $7 AND sequence = $8`,
      [...this.#scope, input.syncDomain, input.streamId, input.sequence],
    );
    if (!result.rows[0]) return undefined;
    const record = await verifyCollectiveSyncRecordV1(result.rows[0].record);
    if (!record) throw new Error("sync_record_corrupt");
    return record;
  }

  async saveSession(
    session: CollectiveSyncSessionV1,
    expectedUpdatedAtLogicalMs?: number | null,
  ): Promise<void> {
    const valid = validateCollectiveSyncSessionV1(session);
    if (!valid) throw new TypeError("invalid_sync_session");
    const result = await this.pool.query(
      `INSERT INTO ${this.#prefix}collective_sync_sessions
        (tenant_id, mesh_id, peer_id, instance_id, policy_domain_id, session_id,
         sync_domain, membership_epoch, membership_configuration_digest,
         updated_at_logical_ms, status, session)
       SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb
       WHERE $14::bigint IS NULL OR EXISTS (
         SELECT 1 FROM ${this.#prefix}collective_sync_sessions existing
          WHERE existing.tenant_id = $1 AND existing.mesh_id = $2
            AND existing.peer_id = $3 AND existing.instance_id = $4
            AND existing.policy_domain_id = $5 AND existing.session_id = $6
            AND existing.updated_at_logical_ms = $14
       )
       ON CONFLICT (tenant_id, mesh_id, peer_id, instance_id, policy_domain_id, session_id)
       DO UPDATE SET updated_at_logical_ms = EXCLUDED.updated_at_logical_ms,
                     status = EXCLUDED.status, session = EXCLUDED.session,
                     updated_at = transaction_timestamp()
       WHERE collective_sync_sessions.sync_domain = EXCLUDED.sync_domain
         AND collective_sync_sessions.membership_epoch = EXCLUDED.membership_epoch
         AND collective_sync_sessions.membership_configuration_digest = EXCLUDED.membership_configuration_digest
         AND (NOT $13::boolean OR collective_sync_sessions.updated_at_logical_ms = $14)
         AND (collective_sync_sessions.updated_at_logical_ms < EXCLUDED.updated_at_logical_ms
              OR (collective_sync_sessions.updated_at_logical_ms = EXCLUDED.updated_at_logical_ms
                  AND collective_sync_sessions.session = EXCLUDED.session))`,
      [
        ...this.#scope,
        valid.sessionId,
        valid.syncDomain,
        valid.membershipEpoch,
        valid.membershipConfigurationDigest,
        valid.updatedAtLogicalMs,
        valid.status,
        JSON.stringify(valid),
        expectedUpdatedAtLogicalMs !== undefined,
        expectedUpdatedAtLogicalMs ?? null,
      ],
    );
    if ((result.rowCount ?? 0) === 0)
      throw new Error("sync_session_conflict_or_time_regression");
  }

  async loadSession(
    sessionId: string,
  ): Promise<CollectiveSyncSessionV1 | undefined> {
    const result = await this.pool.query<{ session: unknown }>(
      `SELECT session FROM ${this.#prefix}collective_sync_sessions
        WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
          AND instance_id = $4 AND policy_domain_id = $5 AND session_id = $6`,
      [...this.#scope, sessionId],
    );
    if (!result.rows[0]) return undefined;
    const valid = validateCollectiveSyncSessionV1(result.rows[0].session);
    if (!valid) throw new Error("sync_session_corrupt");
    return valid;
  }

  async saveReceipt(
    receipt: SignedCollectiveSyncEnvelopeV1<CollectiveSyncReceiptPayloadV1>,
  ): Promise<void> {
    const valid =
      validateSignedCollectiveSyncEnvelopeV1<CollectiveSyncReceiptPayloadV1>(
        receipt,
      );
    if (!valid || valid.payload.type !== "sync.receipt")
      throw new TypeError("invalid_sync_receipt");
    const result = await this.pool.query(
      `INSERT INTO ${this.#prefix}collective_sync_receipts
        (tenant_id, mesh_id, peer_id, instance_id, policy_domain_id,
         message_id, chunk_digest, receipt)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       ON CONFLICT DO NOTHING`,
      [
        ...this.#scope,
        valid.messageId,
        valid.payload.chunkDigest,
        JSON.stringify(valid),
      ],
    );
    if ((result.rowCount ?? 0) > 0) return;
    const existing = await this.pool.query<{ chunk_digest: string }>(
      `SELECT chunk_digest FROM ${this.#prefix}collective_sync_receipts
        WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
          AND instance_id = $4 AND policy_domain_id = $5 AND message_id = $6`,
      [...this.#scope, valid.messageId],
    );
    if (existing.rows[0]?.chunk_digest !== valid.payload.chunkDigest)
      throw new Error("sync_receipt_conflict");
  }

  async saveCertificate(
    certificate: CollectiveCatchUpCertificateV1,
  ): Promise<void> {
    const valid = await verifyCollectiveCatchUpCertificateDigestV1(certificate);
    if (!valid) throw new TypeError("invalid_sync_certificate");
    const result = await this.pool.query(
      `INSERT INTO ${this.#prefix}collective_sync_certificates
        (tenant_id, mesh_id, peer_id, instance_id, policy_domain_id, sync_domain,
         certificate_id, certificate_digest, membership_epoch,
         certified_at_logical_ms, certificate)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
       ON CONFLICT DO NOTHING`,
      [
        ...this.#scope,
        valid.syncDomain,
        valid.certificateId,
        valid.certificateDigest,
        valid.membershipEpoch,
        valid.certifiedAtLogicalMs,
        JSON.stringify(valid),
      ],
    );
    if ((result.rowCount ?? 0) > 0) return;
    const existing = await this.pool.query<{ certificate_digest: string }>(
      `SELECT certificate_digest FROM ${this.#prefix}collective_sync_certificates
        WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
          AND instance_id = $4 AND policy_domain_id = $5 AND certificate_id = $6`,
      [...this.#scope, valid.certificateId],
    );
    if (existing.rows[0]?.certificate_digest !== valid.certificateDigest)
      throw new Error("sync_certificate_conflict");
  }

  async getCertificate(
    certificateId: string,
  ): Promise<CollectiveCatchUpCertificateV1 | undefined> {
    const result = await this.pool.query<{ certificate: unknown }>(
      `SELECT certificate FROM ${this.#prefix}collective_sync_certificates
        WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
          AND instance_id = $4 AND policy_domain_id = $5 AND certificate_id = $6`,
      [...this.#scope, certificateId],
    );
    if (!result.rows[0]) return undefined;
    const valid = await verifyCollectiveCatchUpCertificateDigestV1(
      result.rows[0].certificate,
    );
    if (!valid) throw new Error("sync_certificate_corrupt");
    return valid;
  }

  async latestCertificate(
    syncDomain: string,
  ): Promise<CollectiveCatchUpCertificateV1 | undefined> {
    const result = await this.pool.query<{ certificate: unknown }>(
      `SELECT certificate FROM ${this.#prefix}collective_sync_certificates
        WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
          AND instance_id = $4 AND policy_domain_id = $5 AND sync_domain = $6
        ORDER BY membership_epoch DESC, certified_at_logical_ms DESC,
                 certificate_id DESC LIMIT 1`,
      [...this.#scope, syncDomain],
    );
    if (!result.rows[0]) return undefined;
    const valid = await verifyCollectiveCatchUpCertificateDigestV1(
      result.rows[0].certificate,
    );
    if (!valid) throw new Error("sync_certificate_corrupt");
    return valid;
  }

  async #transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await work(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

function integer(value: string | number, code: string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(code);
  return parsed;
}
function bounds(records: number, bytes: number): void {
  if (
    !Number.isSafeInteger(records) ||
    records < 1 ||
    records > COLLECTIVE_SYNC_MAX_RECORDS_PER_CHUNK_V1 ||
    !Number.isSafeInteger(bytes) ||
    bytes < 1_024 ||
    bytes > COLLECTIVE_SYNC_MAX_CANONICAL_BYTES_V1
  )
    throw new TypeError("invalid_sync_chunk_bounds");
}
