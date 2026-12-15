import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { signMeshEnvelope } from "@agentplat/mesh-crypto";
import {
  MESH_DURABILITY_SCHEMA_VERSION,
  MESH_DURABLE_ENVELOPE_FORMAT,
  MESH_DURABLE_JOURNAL_VERSION,
  verifyMeshDurableJournal,
} from "@agentplat/mesh/durability";
import {
  MESH_PROTOCOL,
  MESH_SIGNATURE_ALGORITHM,
  MESH_WIRE_VERSION,
} from "@agentplat/mesh-protocol";
import {
  PostgresMeshDurableRepository,
  createPostgresPool,
  getCompatibilityStatus,
  getMigrationStatus,
  rollbackConfirmation,
  rollbackMigrations,
  runMigrations,
} from "../dist/index.js";

const enabled = process.env.AGENTPLAT_POSTGRES_TEST === "1";
const schema =
  process.env.AGENTPLAT_POSTGRES_TEST_SCHEMA ?? "agentplat_mesh_test";
const scope = {
  tenantId: "tenant-a",
  meshId: "mesh-a",
  peerId: "peer-b",
  instanceId: "instance-b",
};

async function signedPing({
  messageId,
  senderPeerId,
  senderInstanceId,
  audiencePeerId,
  keyId,
  privateKey,
  sequence = 1,
}) {
  return signMeshEnvelope({
    envelope: {
      protocol: MESH_PROTOCOL,
      wireVersion: MESH_WIRE_VERSION,
      messageId,
      tenantId: "tenant-a",
      meshId: "mesh-a",
      type: "peer.ping",
      sender: { peerId: senderPeerId, instanceId: senderInstanceId },
      audience: { kind: "peer", peerId: audiencePeerId },
      sequence,
      sentAt: "2026-08-01T00:00:00Z",
      expiresAt: "2026-08-01T00:00:30Z",
      payload: { type: "peer.ping" },
      proof: { algorithm: MESH_SIGNATURE_ALGORITHM, keyId },
    },
    privateKey,
  });
}

test(
  "commits inbox, snapshot, journal and outbox atomically with fenced claims",
  {
    skip: enabled
      ? false
      : "set AGENTPLAT_POSTGRES_TEST=1 for PostgreSQL integration tests",
  },
  async () => {
    const pool = createPostgresPool({ options: "-c search_path=pg_catalog" });
    const senderKeys = await crypto.subtle.generateKey(
      MESH_SIGNATURE_ALGORITHM,
      true,
      ["sign", "verify"],
    );
    const receiverKeys = await crypto.subtle.generateKey(
      MESH_SIGNATURE_ALGORITHM,
      true,
      ["sign", "verify"],
    );
    const inbound = await signedPing({
      messageId: "IIIIIIIIIIIIIIIIIIIIIA",
      senderPeerId: "peer-a",
      senderInstanceId: "instance-a",
      audiencePeerId: "peer-b",
      keyId: "key-a",
      privateKey: senderKeys.privateKey,
    });
    const outbound = await signedPing({
      messageId: "OOOOOOOOOOOOOOOOOOOOOA",
      senderPeerId: "peer-b",
      senderInstanceId: "instance-b",
      audiencePeerId: "peer-a",
      keyId: "key-b",
      privateKey: receiverKeys.privateKey,
    });

    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      const migrated = await runMigrations(pool, {
        schema,
        createSchema: true,
      });
      assert.equal(migrated.currentVersion, 5);
      assert.deepEqual(await getCompatibilityStatus(pool, { schema }), {
        legacyInboxRows: 0,
        legacyOutboxRows: 0,
        legacySnapshotRows: 0,
        betaRowsMissingCanonicalBytes: 0,
      });
      const repository = new PostgresMeshDurableRepository(pool, {
        schema,
        maximumPendingInboxRowsPerScope: 8,
      });

      const concurrentScope = {
        ...scope,
        peerId: "peer-c",
        instanceId: "instance-c",
      };
      const concurrentEnvelopes = await Promise.all([
        signedPing({
          messageId: "CCCCCCCCCCCCCCCCCCCCCA",
          senderPeerId: "peer-a",
          senderInstanceId: "instance-a",
          audiencePeerId: "peer-c",
          keyId: "key-a",
          privateKey: senderKeys.privateKey,
          sequence: 1,
        }),
        signedPing({
          messageId: "DDDDDDDDDDDDDDDDDDDDDA",
          senderPeerId: "peer-a",
          senderInstanceId: "instance-a",
          audiencePeerId: "peer-c",
          keyId: "key-a",
          privateKey: senderKeys.privateKey,
          sequence: 2,
        }),
      ]);
      for (const envelope of concurrentEnvelopes) {
        assert.equal(
          (await repository.receive({ scope: concurrentScope, envelope }))
            .accepted,
          true,
        );
      }
      const concurrentClaims = await repository.claimInbox({
        scope: concurrentScope,
        workerId: "worker-concurrent",
        limit: 2,
        leaseDurationMs: 30_000,
      });
      assert.equal(concurrentClaims.length, 2);
      assert.notEqual(
        concurrentClaims[0].claim.leaseToken,
        concurrentClaims[1].claim.leaseToken,
      );
      assert.ok(concurrentClaims.every(({ claim }) => claim.generation === 1));
      const concurrentResults = await Promise.all(
        concurrentClaims.map((claimed, index) =>
          repository.commitInboxTransition({
            inbox: claimed,
            expectedSnapshotRevision: 0,
            transitionId: `concurrent-${index + 1}`,
            outcome: "applied",
            nextState: { winner: index + 1 },
            journal: [],
            outbox: [],
          }),
        ),
      );
      assert.equal(
        concurrentResults.filter((result) => result.committed).length,
        1,
      );
      assert.deepEqual(
        concurrentResults
          .filter((result) => !result.committed)
          .map((result) => result.code),
        ["revision_conflict"],
      );
      assert.equal(
        (await repository.loadSnapshot(concurrentScope)).revision,
        1,
      );

      const first = await repository.receive({ scope, envelope: inbound });
      const duplicate = await repository.receive({ scope, envelope: inbound });
      assert.equal(first.accepted, true);
      assert.equal(duplicate.accepted, true);
      assert.equal(duplicate.duplicate, true);

      const conflicting = await signedPing({
        messageId: inbound.messageId,
        senderPeerId: "peer-a",
        senderInstanceId: "instance-a",
        audiencePeerId: "peer-b",
        keyId: "key-a",
        privateKey: senderKeys.privateKey,
        sequence: 2,
      });
      assert.deepEqual(
        await repository.receive({ scope, envelope: conflicting }),
        { accepted: false, code: "message_conflict" },
      );

      const restartedPool = createPostgresPool({
        options: "-c search_path=pg_catalog",
      });
      const restartedRepository = new PostgresMeshDurableRepository(
        restartedPool,
        { schema, maximumPendingInboxRowsPerScope: 8 },
      );
      const [stale] = await restartedRepository.claimInbox({
        scope,
        workerId: "worker-stale",
        limit: 1,
        leaseDurationMs: 30_000,
      });
      await restartedPool.end();
      await pool.query(
        `UPDATE ${schema}.mesh_inbox
            SET claim_expires_at = transaction_timestamp() - interval '1 second'
          WHERE message_id = $1`,
        [inbound.messageId],
      );
      const [current] = await repository.claimInbox({
        scope,
        workerId: "worker-current",
        limit: 1,
        leaseDurationMs: 30_000,
      });
      assert.equal(current.schemaVersion, MESH_DURABILITY_SCHEMA_VERSION);
      assert.equal(current.envelopeFormat, MESH_DURABLE_ENVELOPE_FORMAT);
      assert.equal(current.envelopeWireVersion, MESH_WIRE_VERSION);
      assert.equal(typeof current.envelopeBytes, "string");
      assert.equal(current.claim.generation, stale.claim.generation + 1);
      assert.deepEqual(
        await repository.commitInboxTransition({
          inbox: stale,
          expectedSnapshotRevision: 0,
          transitionId: "transition-stale",
          outcome: "applied",
          nextState: { applied: false },
          journal: [],
          outbox: [],
        }),
        { committed: false, code: "claim_lost" },
      );

      const committed = await repository.commitInboxTransition({
        inbox: current,
        expectedSnapshotRevision: 0,
        transitionId: "transition-1",
        outcome: "applied",
        nextState: { applied: true, sequence: 1 },
        journal: [{ entryId: "journal-1", kind: "inbox.applied" }],
        outbox: [{ effectId: "effect-1", envelope: outbound }],
      });
      assert.equal(committed.committed, true);
      assert.equal(committed.snapshot.revision, 1);
      assert.equal(committed.snapshot.snapshotFormat, "application/json");
      assert.equal(committed.snapshot.snapshotSchemaVersion, 0);
      assert.equal(committed.outbox.length, 1);
      assert.equal(typeof committed.outbox[0].envelopeBytes, "string");
      assert.equal(
        committed.journal[0].journalVersion,
        MESH_DURABLE_JOURNAL_VERSION,
      );
      assert.equal(
        await verifyMeshDurableJournal({ entries: committed.journal }),
        true,
      );
      assert.deepEqual((await repository.loadSnapshot(scope)).state, {
        applied: true,
        sequence: 1,
      });

      const secondInbound = await signedPing({
        messageId: "SSSSSSSSSSSSSSSSSSSSSA",
        senderPeerId: "peer-a",
        senderInstanceId: "instance-a",
        audiencePeerId: "peer-b",
        keyId: "key-a",
        privateKey: senderKeys.privateKey,
        sequence: 3,
      });
      assert.equal(
        (await repository.receive({ scope, envelope: secondInbound })).accepted,
        true,
      );
      const [conflictingClaim] = await repository.claimInbox({
        scope,
        workerId: "worker-conflict",
        limit: 1,
        leaseDurationMs: 30_000,
      });
      assert.deepEqual(
        await repository.commitInboxTransition({
          inbox: conflictingClaim,
          expectedSnapshotRevision: 1,
          transitionId: "transition-conflict",
          outcome: "applied",
          nextState: { applied: true, sequence: 2 },
          journal: [{ entryId: "journal-conflict", kind: "inbox.applied" }],
          outbox: [{ effectId: "effect-1", envelope: outbound }],
        }),
        { committed: false, code: "outbox_conflict" },
      );
      assert.equal((await repository.loadSnapshot(scope)).revision, 1);
      assert.equal(
        (await repository.inspectJournal({ scope, limit: 10 })).length,
        1,
      );
      assert.equal(
        await repository.abandonInbox({
          inbox: conflictingClaim,
          retryAfterMs: 1_000,
          reasonCode: "outbox_conflict",
        }),
        true,
      );

      const remoteScope = {
        tenantId: "tenant-a",
        meshId: "mesh-a",
        peerId: "peer-a",
        instanceId: "instance-a",
      };
      const [ambiguousDelivery] = await repository.claimOutbox({
        scope,
        workerId: "worker-delivery-stale",
        limit: 1,
        leaseDurationMs: 30_000,
      });
      const remoteFirst = await repository.receive({
        scope: remoteScope,
        envelope: ambiguousDelivery.envelope,
      });
      assert.equal(remoteFirst.accepted, true);
      assert.equal(remoteFirst.duplicate, false);
      assert.ok(await repository.getOutboxClaimRemainingMs(ambiguousDelivery) > 0);
      await pool.query(
        `UPDATE ${schema}.mesh_outbox
            SET claim_expires_at = transaction_timestamp() - interval '1 second'
          WHERE effect_id = $1`,
        [ambiguousDelivery.effectId],
      );
      assert.equal(await repository.getOutboxClaimRemainingMs(ambiguousDelivery), 0);
      const [retriedDelivery] = await repository.claimOutbox({
        scope,
        workerId: "worker-delivery-current",
        limit: 1,
        leaseDurationMs: 30_000,
      });
      assert.deepEqual(retriedDelivery.envelope, ambiguousDelivery.envelope);
      assert.equal(await repository.getOutboxClaimRemainingMs(ambiguousDelivery), 0);
      assert.ok(await repository.getOutboxClaimRemainingMs(retriedDelivery) > 0);
      assert.equal(
        retriedDelivery.envelopeBytes,
        ambiguousDelivery.envelopeBytes,
      );
      const remoteDuplicate = await repository.receive({
        scope: remoteScope,
        envelope: retriedDelivery.envelope,
      });
      assert.equal(remoteDuplicate.accepted, true);
      assert.equal(remoteDuplicate.duplicate, true);
      assert.equal(
        await repository.settleOutbox({
          outbox: ambiguousDelivery,
          settlement: { disposition: "delivered" },
        }),
        false,
      );
      assert.equal(
        await repository.settleOutbox({
          outbox: retriedDelivery,
          settlement: { disposition: "delivered" },
        }),
        true,
      );
      assert.deepEqual(
        await repository.claimOutbox({
          scope,
          workerId: "worker-delivery-final",
          limit: 1,
          leaseDurationMs: 30_000,
        }),
        [],
      );

      const rejectedPredecessorEnvelope = await signedPing({
        messageId: "RRRRRRRRRRRRRRRRRRRRRA",
        senderPeerId: "peer-b",
        senderInstanceId: "instance-b",
        audiencePeerId: "peer-a",
        keyId: "key-b",
        privateKey: receiverKeys.privateKey,
        sequence: 2,
      });
      const impossibleDependentEnvelope = await signedPing({
        messageId: "DDDDDDDDDDDDDDDDDDDDDA",
        senderPeerId: "peer-b",
        senderInstanceId: "instance-b",
        audiencePeerId: "peer-a",
        keyId: "key-b",
        privateKey: receiverKeys.privateKey,
        sequence: 3,
      });
      const predecessorCommit = await repository.commitLocalTransition({
        scope,
        expectedSnapshotRevision: 1,
        transitionId: "transition-rejected-predecessor",
        nextState: { applied: true, sequence: 2 },
        journal: [
          {
            entryId: "journal-rejected-predecessor",
            kind: "local.transition",
          },
        ],
        outbox: [
          {
            effectId: "effect-rejected-predecessor",
            envelope: rejectedPredecessorEnvelope,
          },
        ],
      });
      assert.equal(predecessorCommit.committed, true);
      const [rejectedPredecessor] = await repository.claimOutbox({
        scope,
        workerId: "worker-rejected-predecessor",
        limit: 1,
        leaseDurationMs: 30_000,
      });
      assert.equal(
        await repository.settleOutbox({
          outbox: rejectedPredecessor,
          settlement: {
            disposition: "permanent_rejection",
            reasonCode: "remote_rejection",
          },
        }),
        true,
      );
      await assert.rejects(
        () =>
          repository.commitLocalTransition({
            scope,
            expectedSnapshotRevision: 2,
            transitionId: "transition-impossible-dependent",
            nextState: { applied: true, sequence: 3 },
            journal: [
              {
                entryId: "journal-impossible-dependent",
                kind: "local.transition",
              },
            ],
            outbox: [
              {
                effectId: "effect-impossible-dependent",
                dependsOnEffectId: "effect-rejected-predecessor",
                envelope: impossibleDependentEnvelope,
              },
            ],
          }),
        /dependency was rejected/u,
      );
      assert.equal((await repository.loadSnapshot(scope)).revision, 2);

      const journal = await repository.inspectJournal({ scope, limit: 10 });
      assert.equal(await verifyMeshDurableJournal({ entries: journal }), true);
      await pool.query(
        `ALTER TABLE ${schema}.mesh_journal
           DROP CONSTRAINT mesh_journal_compatibility_metadata_check`,
      );
      try {
        await pool.query(
          `UPDATE ${schema}.mesh_journal SET journal_version = 2
            WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
              AND instance_id = $4`,
          [scope.tenantId, scope.meshId, scope.peerId, scope.instanceId],
        );
        await assert.rejects(
          () => repository.inspectJournal({ scope, limit: 10 }),
          /journal version is invalid/u,
        );
      } finally {
        await pool.query(
          `UPDATE ${schema}.mesh_journal SET journal_version = 1
            WHERE tenant_id = $1 AND mesh_id = $2 AND peer_id = $3
              AND instance_id = $4`,
          [scope.tenantId, scope.meshId, scope.peerId, scope.instanceId],
        );
        await pool.query(
          `ALTER TABLE ${schema}.mesh_journal
             ADD CONSTRAINT mesh_journal_compatibility_metadata_check CHECK (
               wrapper_schema_version IN (1, 2) AND journal_version = 1
             )`,
        );
      }
      repository.close();
      assert.equal((await pool.query("SELECT 1 AS ok")).rows[0].ok, 1);

      const status = await getMigrationStatus(pool, { schema });
      assert.equal(status.currentVersion, 5);
      const repairRollback = await rollbackMigrations(pool, {
        schema,
        expectedCurrentVersion: 5,
        confirm: rollbackConfirmation(schema, 5),
        verifiedBackup: true,
      });
      assert.equal(repairRollback.currentVersion, 4);
      const rolledBack = await rollbackMigrations(pool, {
        schema,
        expectedCurrentVersion: 4,
        confirm: rollbackConfirmation(schema, 4),
        allowDataLoss: true,
        verifiedBackup: true,
        allowIncompatibleRows: true,
      });
      assert.equal(rolledBack.currentVersion, 3);
      const planningRollback = await rollbackMigrations(pool, {
        schema,
        expectedCurrentVersion: 3,
        confirm: rollbackConfirmation(schema, 3),
        allowDataLoss: true,
        verifiedBackup: true,
        allowIncompatibleRows: true,
      });
      assert.equal(planningRollback.currentVersion, 2);
      await assert.rejects(
        () =>
          rollbackMigrations(pool, {
            schema,
            expectedCurrentVersion: 2,
            confirm: rollbackConfirmation(schema),
            allowDataLoss: true,
            verifiedBackup: true,
          }),
        /drained v1 rows or an explicit loss decision/u,
      );
      const alphaRollback = await rollbackMigrations(pool, {
        schema,
        expectedCurrentVersion: 2,
        confirm: rollbackConfirmation(schema),
        allowDataLoss: true,
        verifiedBackup: true,
        allowIncompatibleRows: true,
      });
      assert.equal(alphaRollback.currentVersion, 1);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await pool.end();
    }
  },
);

function barrierPool(pool, matches = () => false) {
  const connected = Promise.withResolvers();
  const paused = Promise.withResolvers();
  const resume = Promise.withResolvers();
  return {
    connected: connected.promise,
    paused: paused.promise,
    resume: resume.resolve,
    connection: {
      async connect() {
        const client = await pool.connect();
        connected.resolve(client.processID);
        return {
          async query(text, values) {
            const result = await client.query(text, values);
            if (matches(text)) {
              paused.resolve();
              await resume.promise;
            }
            return result;
          },
          release: () => client.release(),
        };
      },
    },
  };
}

async function waitForBlock(pool, blocker, waiter, waitingResult) {
  const finished = waitingResult.then(
    () => true,
    () => true,
  );
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const {
      rows: [row],
    } = await pool.query(
      "SELECT $1::integer = ANY(pg_blocking_pids($2::integer)) AS blocked",
      [blocker, waiter],
    );
    if (row.blocked) return true;
    if (await Promise.race([finished, delay(5, false)])) return false;
  }
  assert.fail("the contender did not wait for the scope lock");
}

async function createOutboxChain(chainScope, depth, keys) {
  const drafts = [];
  for (let index = 0; index < depth; index += 1) {
    const messageId = Buffer.alloc(16);
    messageId.writeUInt32BE(index + 1, 12);
    drafts.push({
      effectId: `effect-${index}`,
      ...(index > 0 ? { dependsOnEffectId: `effect-${index - 1}` } : {}),
      envelope: await signedPing({
        messageId: messageId.toString("base64url"),
        senderPeerId: chainScope.peerId,
        senderInstanceId: chainScope.instanceId,
        audiencePeerId: "peer-a",
        keyId: "key-b",
        privateKey: keys.privateKey,
        sequence: index + 1,
      }),
    });
  }
  return drafts;
}

test(
  "permanent rejection and cross-transition dependency insertion serialize through the whole chain",
  {
    skip: !enabled,
    timeout: 15_000,
  },
  async (t) => {
    // Override the session default to exercise explicit READ COMMITTED after a lock wait.
    const pool = createPostgresPool({
      options:
        "-c default_transaction_isolation=repeatable\\ read -c statement_timeout=4000",
    });
    const raceSchema = `mesh_race_${crypto.randomUUID().replaceAll("-", "")}`;
    const options = { schema: raceSchema };
    try {
      await runMigrations(pool, { ...options, createSchema: true });
      const repository = new PostgresMeshDurableRepository(pool, options);
      const keys = await crypto.subtle.generateKey(
        MESH_SIGNATURE_ALGORITHM,
        true,
        ["sign", "verify"],
      );
      for (const depth of [1, 10, 100]) {
        for (const insertFirst of [true, false]) {
          for (const viaInbox of [false, true]) {
            await t.test(
              `depth ${depth}, ${insertFirst ? "insertion" : "rejection"} first, ${viaInbox ? "inbox" : "local"} transition`,
              async () => {
                const chainScope = {
                  ...scope,
                  instanceId: `chain-${depth}-${insertFirst}-${viaInbox}`,
                };
                const drafts = await createOutboxChain(
                  chainScope,
                  depth + 1,
                  keys,
                );
                const claims = {
                  scope: chainScope,
                  workerId: "worker",
                  limit: 4,
                  leaseDurationMs: 30_000,
                };
                const initial = await repository.commitLocalTransition({
                  scope: chainScope,
                  expectedSnapshotRevision: 0,
                  transitionId: "initial",
                  nextState: {},
                  journal: [],
                  outbox: drafts.slice(0, -1),
                });
                assert.equal(initial.committed, true);
                const claimed = await repository.claimOutbox(claims);
                assert.deepEqual(
                  claimed.map(({ effectId }) => effectId),
                  ["effect-0"],
                );

                let inbox;
                if (viaInbox) {
                  const envelope = await signedPing({
                    messageId: "IIIIIIIIIIIIIIIIIIIIIA",
                    senderPeerId: "peer-a",
                    senderInstanceId: "instance-a",
                    audiencePeerId: chainScope.peerId,
                    keyId: "key-b",
                    privateKey: keys.privateKey,
                  });
                  assert.equal(
                    (await repository.receive({ scope: chainScope, envelope }))
                      .accepted,
                    true,
                  );
                  [inbox] = await repository.claimInbox(claims);
                }
                const insertion = barrierPool(
                  pool,
                  (sql) =>
                    insertFirst && /SELECT effect_id, status FROM/u.test(sql),
                );
                const rejection = barrierPool(
                  pool,
                  (sql) => !insertFirst && /WITH RECURSIVE blocked/u.test(sql),
                );
                const writing = new PostgresMeshDurableRepository(
                  insertion.connection,
                  options,
                );
                const rejecting = new PostgresMeshDurableRepository(
                  rejection.connection,
                  options,
                );
                const transition = {
                  expectedSnapshotRevision: 1,
                  transitionId: "late-child",
                  nextState: { late: true },
                  journal: [],
                  outbox: drafts.slice(-1),
                };
                const insert = () =>
                  viaInbox
                    ? writing.commitInboxTransition({
                        ...transition,
                        inbox,
                        outcome: "applied",
                      })
                    : writing.commitLocalTransition({
                        ...transition,
                        scope: chainScope,
                      });
                const reject = () =>
                  rejecting.settleOutbox({
                    outbox: claimed[0],
                    settlement: {
                      disposition: "permanent_rejection",
                      reasonCode: "remote_rejection",
                    },
                  });

                const first = insertFirst ? insertion : rejection;
                const second = insertFirst ? rejection : insertion;
                const firstResult = insertFirst ? insert() : reject();
                let secondResult;
                let blocked;
                try {
                  await Promise.race([
                    first.paused,
                    firstResult.then(() =>
                      assert.fail("the first transaction did not pause"),
                    ),
                  ]);
                  secondResult = insertFirst
                    ? reject()
                    : assert.rejects(insert(), /dependency was rejected/u);
                  // Observe a real PostgreSQL lock wait before opening either barrier.
                  blocked = await waitForBlock(
                    pool,
                    await first.connected,
                    await second.connected,
                    secondResult,
                  );
                } finally {
                  first.resume();
                  second.resume();
                  const outcomes = await Promise.allSettled([
                    firstResult,
                    secondResult,
                  ]);
                  for (const outcome of outcomes) {
                    if (outcome.status === "rejected") throw outcome.reason;
                  }
                }
                if (insertFirst) {
                  assert.equal((await firstResult).committed, true);
                  assert.equal(await secondResult, true);
                } else {
                  assert.equal(await firstResult, true);
                }
                assert.equal(
                  (await repository.loadSnapshot(chainScope)).revision,
                  insertFirst ? 2 : 1,
                );
                assert.deepEqual(await repository.claimOutbox(claims), []);
                const { rows } = await pool.query(
                  `SELECT effect_id, status, reason_code FROM ${raceSchema}.mesh_outbox
               WHERE instance_id = $1`,
                  [chainScope.instanceId],
                );
                assert.equal(rows.length, depth + Number(insertFirst));
                for (const row of rows) {
                  assert.equal(row.status, "rejected", row.effect_id);
                  assert.equal(
                    row.reason_code,
                    row.effect_id === "effect-0"
                      ? "remote_rejection"
                      : "dependency_rejected",
                  );
                }
                assert.equal(blocked, true);
              },
            );
          }
        }
      }
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS ${raceSchema} CASCADE`);
      await pool.end();
    }
  },
);

test(
  "the outbox dependency repair terminalizes historical stranded rows",
  { skip: !enabled },
  async () => {
    const pool = createPostgresPool();
    const repairSchema = `mesh_repair_${crypto.randomUUID().replaceAll("-", "")}`;
    const options = { schema: repairSchema };
    try {
      await runMigrations(pool, { ...options, createSchema: true });
      await rollbackMigrations(pool, {
        ...options,
        expectedCurrentVersion: 5,
        confirm: rollbackConfirmation(repairSchema, 5),
        verifiedBackup: true,
      });
      const repository = new PostgresMeshDurableRepository(pool, options);
      const keys = await crypto.subtle.generateKey(
        MESH_SIGNATURE_ALGORITHM,
        true,
        ["sign", "verify"],
      );
      const drafts = await createOutboxChain(scope, 101, keys);
      const independent = { ...drafts.pop(), dependsOnEffectId: undefined };
      const commit = await repository.commitLocalTransition({
        scope,
        expectedSnapshotRevision: 0,
        transitionId: "initial",
        nextState: {},
        journal: [],
        outbox: [...drafts, independent],
      });
      assert.equal(commit.committed, true);
      await pool.query(
        `UPDATE ${repairSchema}.mesh_outbox
          SET status = 'rejected', reason_code = 'remote_rejection', settled_at = now()
        WHERE effect_id = 'effect-0'`,
      );
      assert.equal((await runMigrations(pool, options)).currentVersion, 5);
      const { rows } = await pool.query(
        `SELECT status, reason_code, count(*)::integer AS count
         FROM ${repairSchema}.mesh_outbox GROUP BY status, reason_code
        ORDER BY status, reason_code`,
      );
      assert.deepEqual(rows, [
        { status: "pending", reason_code: null, count: 1 },
        { status: "rejected", reason_code: "dependency_rejected", count: 99 },
        { status: "rejected", reason_code: "remote_rejection", count: 1 },
      ]);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS ${repairSchema} CASCADE`);
      await pool.end();
    }
  },
);

test(
  "set-based outbox claims skip locked rows and retain causal eligibility",
  { skip: !enabled },
  async () => {
    const pool = createPostgresPool({ options: "-c statement_timeout=4000" });
    const claimSchema = `mesh_claim_${crypto.randomUUID().replaceAll("-", "")}`;
    const options = { schema: claimSchema };
    const barrier = barrierPool(pool, (sql) => /WITH selected AS/u.test(sql));
    let first;
    try {
      await runMigrations(pool, { ...options, createSchema: true });
      const repository = new PostgresMeshDurableRepository(pool, options);
      const pausedRepository = new PostgresMeshDurableRepository(
        barrier.connection,
        options,
      );
      const keys = await crypto.subtle.generateKey(
        MESH_SIGNATURE_ALGORITHM,
        true,
        ["sign", "verify"],
      );
      const drafts = await createOutboxChain(scope, 4, keys);
      const [root, dependent, ...others] = drafts;
      const committed = await repository.commitLocalTransition({
        scope,
        expectedSnapshotRevision: 0,
        transitionId: "initial",
        nextState: {},
        journal: [],
        outbox: [
          root,
          dependent,
          ...others.map((draft) => ({
            ...draft,
            dependsOnEffectId: undefined,
          })),
        ],
      });
      assert.equal(committed.committed, true);
      const claims = {
        scope,
        workerId: "worker-a",
        limit: 1,
        leaseDurationMs: 30_000,
      };
      first = pausedRepository.claimOutbox(claims);
      await Promise.race([
        barrier.paused,
        first.then(() => assert.fail("the claim transaction did not pause")),
      ]);
      const next = await repository.claimOutbox({
        ...claims,
        workerId: "worker-b",
        limit: 4,
      });
      assert.deepEqual(
        next.map(({ effectId }) => effectId),
        ["effect-2", "effect-3"],
      );
      barrier.resume();
      const [claimedRoot] = await first;
      assert.equal(claimedRoot.effectId, root.effectId);
      assert.equal(
        await repository.settleOutbox({
          outbox: claimedRoot,
          settlement: { disposition: "delivered" },
        }),
        true,
      );
      const [claimedDependent] = await repository.claimOutbox(claims);
      assert.equal(claimedDependent.effectId, dependent.effectId);
      const tokens = [claimedRoot, claimedDependent, ...next].map(
        ({ claim }) => claim.leaseToken,
      );
      assert.equal(new Set(tokens).size, 4);
    } finally {
      barrier.resume();
      await Promise.allSettled([first]);
      await pool.query(`DROP SCHEMA IF EXISTS ${claimSchema} CASCADE`);
      await pool.end();
    }
  },
);
