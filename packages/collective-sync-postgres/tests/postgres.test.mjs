import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createCollectiveSyncRecordV1 } from "@agentplat/collective-sync";
import { Pool } from "pg";
import {
  PostgresCollectiveSyncRepositoryV1,
  getMigrationStatus,
  rollbackConfirmation,
  rollbackMigrations,
  runMigrations,
} from "../dist/index.js";
import { PostgresExecutionCheckpointRepositoryV1 } from "../dist/checkpoints.js";

const integration = process.env.AGENTPLAT_POSTGRES_TEST === "1";
const binding = {
  epoch: 1,
  configurationDigest: `sha256:${"a".repeat(64)}`,
  memberPeerIds: ["peer.1", "peer.2", "peer.3"],
  memberInstances: [
    { peerId: "peer.1", instanceId: "instance.1" },
    { peerId: "peer.2", instanceId: "instance.2" },
    { peerId: "peer.3", instanceId: "instance.3" },
  ],
};

test("repository construction and migration import perform no I/O", async () => {
  const pool = new Pool({
    connectionString: "postgresql://invalid.invalid/unused",
  });
  assert.doesNotThrow(
    () =>
      new PostgresCollectiveSyncRepositoryV1(pool, options("sync_import_test")),
  );
  assert.doesNotThrow(
    () =>
      new PostgresExecutionCheckpointRepositoryV1(
        pool,
        options("sync_import_test"),
      ),
  );
  await pool.end();
});

test(
  "PostgreSQL resumes causal heads and session cursors after restart",
  { skip: !integration },
  async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const schema = `collective_sync_${randomUUID().replaceAll("-", "")}`;
    try {
      assert.equal(
        (await runMigrations(pool, { schema, createSchema: true }))
          .currentVersion,
        3,
      );
      assert.equal(
        (await getMigrationStatus(pool, { schema })).pendingVersions.length,
        0,
      );
      const firstRepository = new PostgresCollectiveSyncRepositoryV1(
        pool,
        options(schema),
      );
      const first = await syncRecord(1, null, "one");
      const second = await syncRecord(2, first.recordDigest, "two");
      const [left, right] = await Promise.all([
        firstRepository.append({
          syncDomain: "mission.1",
          membership: binding,
          records: [first],
        }),
        firstRepository.append({
          syncDomain: "mission.1",
          membership: binding,
          records: [first],
        }),
      ]);
      assert.equal(
        left.acceptedRecordDigests.length + right.acceptedRecordDigests.length,
        1,
      );
      await firstRepository.append({
        syncDomain: "mission.1",
        membership: binding,
        records: [second],
      });
      const session = {
        schemaVersion: 1,
        sessionId: "sync.session.1",
        syncDomain: "mission.1",
        membershipEpoch: 1,
        membershipConfigurationDigest: binding.configurationDigest,
        targetFrontier: null,
        sourcePeerIds: [],
        cursors: [
          { streamId: "stream.1", sequence: 1, headDigest: first.recordDigest },
        ],
        importedRecordDigests: [first.recordDigest],
        status: "transferring",
        certificateId: null,
        failureCode: null,
        updatedAtLogicalMs: 10,
      };
      await firstRepository.saveSession(session);
      await firstRepository.saveSession(session);
      await assert.rejects(
        firstRepository.saveSession({ ...session, status: "certifying" }),
        /sync_session_conflict_or_time_regression/,
      );
      await firstRepository.saveSession(
        {
          ...session,
          status: "certifying",
          updatedAtLogicalMs: 11,
        },
        10,
      );
      await assert.rejects(
        firstRepository.saveSession({ ...session, updatedAtLogicalMs: 12 }, 10),
        /sync_session_conflict_or_time_regression/,
      );

      const restarted = new PostgresCollectiveSyncRepositoryV1(
        pool,
        options(schema),
      );
      assert.equal(
        (
          await restarted.frontier({
            syncDomain: "mission.1",
            membership: binding,
          })
        ).entries[0].sequence,
        2,
      );
      assert.equal(
        (await restarted.loadSession("sync.session.1")).cursors[0].sequence,
        1,
      );
      const chunk = await restarted.readAfter({
        syncDomain: "mission.1",
        membership: binding,
        cursors: [
          { streamId: "stream.1", sequence: 1, headDigest: first.recordDigest },
        ],
        maximumRecords: 10,
        maximumBytes: 100_000,
      });
      assert.deepEqual(
        chunk.records.map(({ recordDigest }) => recordDigest),
        [second.recordDigest],
      );
      const fork = await syncRecord(2, first.recordDigest, "fork");
      await assert.rejects(
        restarted.append({
          syncDomain: "mission.1",
          membership: binding,
          records: [fork],
        }),
        /sync_stream_fork/,
      );
      assert.equal(
        (
          await restarted.frontier({
            syncDomain: "mission.1",
            membership: binding,
          })
        ).entries[0].headDigest,
        second.recordDigest,
      );
    } finally {
      await pool
        .query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
        .catch(() => undefined);
      await pool.end();
    }
  },
);

test(
  "migration 003 preserves legacy records and keeps prefix responses within budget",
  { skip: !integration },
  async (t) => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const schema = `collective_sync_${randomUUID().replaceAll("-", "")}`;
    const table = `"${schema}".collective_sync_records`;
    try {
      await runMigrations(pool, { schema, createSchema: true });
      const first = await syncRecord(1, null, "one");
      const second = await syncRecord(2, first.recordDigest, "x".repeat(650));
      const third = await syncRecord(3, second.recordDigest, "y".repeat(650));
      const fourth = await syncRecord(4, third.recordDigest, "four");
      const newStream = await syncRecord(1, null, "new stream", "stream.0");
      const input = { syncDomain: first.syncDomain, membership: binding };
      const repository = new PostgresCollectiveSyncRepositoryV1(
        pool,
        options(schema),
      );
      await repository.append({ ...input, records: [first] });
      assert.equal(
        (
          await rollbackMigrations(pool, {
            schema,
            expectedCurrentVersion: 3,
            confirm: rollbackConfirmation(schema, 3),
            allowDataLoss: true,
            verifiedBackup: true,
          })
        ).currentVersion,
        2,
      );
      assert.equal((await runMigrations(pool, { schema })).currentVersion, 3);
      assert.equal(
        (await pool.query(`SELECT canonical_bytes FROM ${table}`)).rows[0]
          .canonical_bytes,
        null,
      );
      const pinned = (
        await repository.append({ ...input, records: [second, third] })
      ).frontier;
      await repository.append({ ...input, records: [fourth, newStream] });

      let transferred = 0;
      const transferredBytes = [];
      const measured = new PostgresCollectiveSyncRepositoryV1(
        {
          query: async (sql, parameters) => {
            const result = await pool.query(sql, parameters);
            if (sql.includes("sized.candidate_count")) {
              transferred = result.rows.length;
              transferredBytes.push(
                Buffer.byteLength(JSON.stringify(result.rows)),
              );
            }
            return result;
          },
        },
        options(schema),
      );
      let cursors = [];
      for (const [index, expected] of [first, second, third].entries()) {
        const chunk = await measured.readAfter({
          ...input,
          cursors,
          through: pinned.entries,
          maximumRecords: 128,
          maximumBytes: 1_200,
        });
        assert.deepEqual(
          chunk.records.map(({ recordDigest }) => recordDigest),
          [expected.recordDigest],
        );
        assert.equal(transferred, 1);
        assert.equal(chunk.hasMore, index < 2);
        cursors = chunk.nextCursors;
      }
      assert.deepEqual(
        (await repository.frontier(input)).entries.map(
          ({ sequence }) => sequence,
        ),
        [1, 4],
      );
      t.diagnostic(
        `bounded PostgreSQL result bytes per chunk: ${transferredBytes.join(", ")}`,
      );
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  },
);

test(
  "opposite PostgreSQL append orders lock the same first stream",
  { skip: !integration, timeout: 15_000 },
  async (t) => {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      options: "-c statement_timeout=5000",
    });
    const schema = `collective_sync_${randomUUID().replaceAll("-", "")}`;
    const firstLocked = Promise.withResolvers();
    const secondAttempt = Promise.withResolvers();
    const unblock = Promise.withResolvers();
    const statements = [0, 0];
    try {
      await runMigrations(pool, { schema, createSchema: true });
      const a = await syncRecord(1, null, "one", "A");
      const b = await syncRecord(1, null, "one", "B");
      const a2 = await syncRecord(2, a.recordDigest, "two", "A");
      const b2 = await syncRecord(2, b.recordDigest, "two", "B");
      const input = { syncDomain: a.syncDomain, membership: binding };
      const repository = new PostgresCollectiveSyncRepositoryV1(
        pool,
        options(schema),
      );
      await repository.append({ ...input, records: [a, b] });

      const instrumented = (first) =>
        new PostgresCollectiveSyncRepositoryV1(
          {
            query: pool.query.bind(pool),
            connect: async () => {
              const connection = await pool.connect();
              let reported = false;
              return {
                release: () => connection.release(),
                query: async (sql, parameters) => {
                  if (!["BEGIN", "COMMIT", "ROLLBACK"].includes(sql))
                    statements[first ? 0 : 1]++;
                  const result = connection.query(sql, parameters);
                  if (!reported && sql.includes("FOR UPDATE")) {
                    reported = true;
                    if (first) {
                      await result;
                      firstLocked.resolve(parameters.at(-1));
                      await unblock.promise;
                    } else {
                      secondAttempt.resolve(parameters.at(-1));
                    }
                  }
                  return result;
                },
              };
            },
          },
          options(schema),
        );
      const left = instrumented(true).append({ ...input, records: [b2, a2] });
      const leftStream = await Promise.race([firstLocked.promise, left]);
      const right = instrumented(false).append({ ...input, records: [a2, b2] });
      const rightStream = await Promise.race([secondAttempt.promise, right]);
      unblock.resolve();
      const [insert, duplicate] = await Promise.all([left, right]);
      assert.deepEqual([leftStream, rightStream], ["A", "A"]);
      assert.deepEqual(insert.acceptedRecordDigests, [
        b2.recordDigest,
        a2.recordDigest,
      ]);
      assert.deepEqual(duplicate.duplicateRecordDigests, [
        a2.recordDigest,
        b2.recordDigest,
      ]);
      assert.deepEqual(statements, [6, 5]);
      t.diagnostic(
        "append statements before frontier read: 6 for two inserts, 5 for two duplicates",
      );
    } finally {
      unblock.resolve();
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  },
);

test(
  "signed PostgreSQL replay survives process exits at the three durable boundaries",
  { skip: !integration, timeout: 60_000 },
  async (t) => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const fixture = fileURLToPath(
      new URL("./fixtures/replay-worker.mjs", import.meta.url),
    );
    const worker = promisify(execFile);
    try {
      for (const [cut, batchSize] of [
        ["stored", 1],
        ["partial", 2],
        ["before_progress", 128],
      ]) {
        const schema = `collective_sync_${randomUUID().replaceAll("-", "")}`;
        const args = [fixture, schema, String(batchSize)];
        try {
          await runMigrations(pool, { schema, createSchema: true });
          const effects = `"${schema}".domain_effects`;
          await pool.query(
            `CREATE TABLE ${effects} (sequence integer PRIMARY KEY, attempts integer NOT NULL)`,
          );
          await assert.rejects(
            worker(process.execPath, [...args, cut], { timeout: 15_000 }),
            { code: 73 },
          );
          const repository = new PostgresCollectiveSyncRepositoryV1(
            pool,
            options(schema),
          );
          const stored = await repository.frontier({
            syncDomain: "mission.1",
            membership: binding,
          });
          assert.equal(stored.entries[0].sequence, batchSize);
          assert.equal(
            await repository.latestCertificate("mission.1"),
            undefined,
          );
          const before = await pool.query(
            `SELECT count(*)::integer AS count FROM ${effects}`,
          );
          assert.equal(
            before.rows[0].count,
            { stored: 0, partial: 1, before_progress: batchSize }[cut],
          );

          const result = await worker(process.execPath, [...args, "resume"], {
            timeout: 15_000,
          });
          assert.deepEqual(JSON.parse(result.stdout), {
            ready: true,
            attestations: 2,
            sequence: batchSize + 1,
          });
          const final = await pool.query(
            `SELECT sequence, attempts FROM ${effects} ORDER BY sequence`,
          );
          assert.deepEqual(
            final.rows.map(({ sequence }) => sequence),
            Array.from({ length: batchSize + 1 }, (_, index) => index + 1),
          );
          assert.deepEqual(
            final.rows.map(({ attempts }) => attempts),
            final.rows.map(({ sequence }) =>
              sequence <= before.rows[0].count ? 2 : 1,
            ),
          );
          t.diagnostic(
            `process exit ${cut}, batch size ${batchSize}, recovered ${final.rows.length} effects`,
          );
        } finally {
          await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        }
      }
    } finally {
      await pool.end();
    }
  },
);

function options(schema) {
  return {
    schema,
    tenantId: "tenant.1",
    meshId: "mesh.1",
    peerId: "peer.1",
    instanceId: "instance.1",
    policyDomainId: "policy.1",
  };
}

function syncRecord(sequence, predecessorDigest, value, streamId = "stream.1") {
  return createCollectiveSyncRecordV1({
    tenantId: "tenant.1",
    meshId: "mesh.1",
    policyDomainId: "policy.1",
    syncDomain: "mission.1",
    streamId,
    sequence,
    predecessorDigest,
    payload: { value },
    createdAtLogicalMs: sequence,
  });
}
