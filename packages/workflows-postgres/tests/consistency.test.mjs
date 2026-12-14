import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import {
  createProcessDefinitionV1,
  createProcessSignalV1,
  InMemoryProcessRunnerV1,
} from "@agentplat/workflows";
import {
  PostgresWorkflowStoreV1,
  getMigrationStatus,
  rollbackConfirmation,
  rollbackMigrations,
  runMigrations,
} from "@agentplat/workflows-postgres";
import { Pool } from "pg";

const integration = process.env.AGENTPLAT_POSTGRES_TEST === "1";
const initial = {
  tenantId: "tenant-a",
  runId: "run-a",
  processId: "process-a",
  processVersion: "1",
  operationId: "start",
  idempotencyKey: "start",
  logicalTime: "2026-08-28T12:00:00.000Z",
};
const { tenantId, runId } = initial;
const later = "2026-08-28T12:00:01.000Z";

function mutation(id, logicalTime = later) {
  return { tenantId, runId, operationId: id, idempotencyKey: id, logicalTime };
}

function signal(signalId, signalType = "review.recorded") {
  return {
    signalId,
    signalType,
    sourceType: "test",
    sourceId: "review",
    receivedAt: later,
  };
}

async function fixture(run, { timeoutMs, limits } = {}) {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const schema = `workflow_consistency_${randomUUID().replaceAll("-", "")}`;
  try {
    await runMigrations(pool, { schema, createSchema: true });
    const store = new PostgresWorkflowStoreV1(pool, { schema });
    const runner = new InMemoryProcessRunnerV1(store);
    await runner.registerProcessDefinition(
      tenantId,
      createProcessDefinitionV1({
        processId: initial.processId,
        version: "1",
        name: "Review",
        ...(limits ? { limits } : {}),
        stages: [
          {
            schemaVersion: 1,
            stageId: "review",
            name: "Review",
            kind: "await_signal",
            dependsOn: [],
            signalType: "review.recorded",
            ...(timeoutMs ? { timeoutMs } : {}),
          },
        ],
      }),
    );
    await run({ pool, schema, store, runner });
  } finally {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  }
}

test(
  "PostgreSQL starts recover from an acknowledged or interrupted initial transaction",
  { skip: !integration },
  async () => {
    await fixture(async ({ pool, schema, store, runner }) => {
      const create = store.createProcessRunWithStart.bind(store);
      store.createProcessRunWithStart = async (...args) => {
        await create(...args);
        throw new Error("response lost after creation");
      };
      await assert.rejects(runner.start(initial), /response lost/u);
      assert.equal((await runner.describe(initial)).revision, 0);
      assert.equal(await store.countOperations(tenantId, runId), 1);
      const reopen = () =>
        new InMemoryProcessRunnerV1(
          new PostgresWorkflowStoreV1(pool, { schema }),
        );
      await assert.rejects(
        reopen().start({ ...initial, input: { changed: true } }),
        /idempotency/u,
      );
      const [first, second] = await Promise.all([
        reopen().start(initial),
        reopen().start(initial),
      ]);
      assert.deepEqual(first.run, second.run);
      assert.equal(first.run.status, "waiting");
      assert.equal(first.run.revision, 1);
      assert.equal(await store.countOperations(tenantId, runId), 1);

      const variants = ["run-b", "run-c"].map((id) => ({
        ...initial,
        runId: id,
        operationId: "shared-start",
        idempotencyKey: "shared-start",
      }));
      const racers = await Promise.allSettled(
        variants.map((input) => reopen().start(input)),
      );
      assert.equal(
        racers.filter(({ status }) => status === "fulfilled").length,
        1,
      );
      const rejected = racers.findIndex(({ status }) => status === "rejected");
      assert.match(racers[rejected].reason.message, /idempotency/u);
      assert.equal(await reopen().describe(variants[rejected]), undefined);
      const { rows: transitions } = await pool.query(
        `SELECT revision FROM "${schema}".workflow_transition_events
        WHERE tenant_id=$1 AND run_id=$2 ORDER BY revision`,
        [tenantId, runId],
      );
      assert.deepEqual(
        transitions.map(({ revision }) => Number(revision)),
        [0, 1],
      );

      const previous = await rollbackMigrations(pool, {
        schema,
        expectedCurrentVersion: 2,
        confirm: rollbackConfirmation(schema, 2),
        verifiedBackup: true,
      });
      assert.equal(previous.currentVersion, 1);
      assert.deepEqual(
        (await getMigrationStatus(pool, { schema })).pendingVersions,
        [2],
      );
      assert.equal((await runMigrations(pool, { schema })).currentVersion, 2);
      assert.deepEqual((await reopen().start(initial)).run, first.run);
    });
  },
);

test(
  "PostgreSQL atomically admits concurrent signals and reserves one cancellation",
  { skip: !integration },
  async () => {
    await fixture(
      async ({ pool, schema, store, runner }) => {
        const { run } = await runner.start(initial);
        for (let i = 0; i < 6; i++)
          assert.deepEqual(
            (
              await runner.advance({
                ...mutation(`poll-${i}`),
                retainNoProgress: false,
              })
            ).run,
            run,
          );
        assert.equal(await store.countOperations(tenantId, runId), 1);
        const requests = Array.from({ length: 7 }, (_, i) => ({
          ...mutation(`signal-${i}`),
          signal: signal(`signal-${i}`, "unrelated"),
        }));
        const reopen = () =>
          new InMemoryProcessRunnerV1(
            new PostgresWorkflowStoreV1(pool, { schema }),
          );
        const responses = await Promise.allSettled(
          requests.map((input) => reopen().signal(input)),
        );
        assert.equal(
          responses.filter(({ status }) => status === "fulfilled").length,
          3,
        );
        for (const { status, reason } of responses)
          if (status === "rejected")
            assert.match(reason.message, /retained operation limit/u);
        assert.equal(await store.countSignals(tenantId, runId), 3);
        assert.equal(await store.countOperations(tenantId, runId), 4);
        const admitted =
          requests[responses.findIndex(({ status }) => status === "fulfilled")];
        assert.equal((await reopen().signal(admitted)).disposition, "replayed");
        await assert.rejects(
          reopen().signal({ ...admitted, signal: signal("changed") }),
          /idempotency/u,
        );

        const input = {
          ...mutation("cancel"),
          reasonCode: "operator_requested",
        };
        const canceled = await runner.cancel(input);
        assert.equal(canceled.run.status, "canceled");
        assert.deepEqual(await reopen().cancel(input), {
          ...canceled,
          disposition: "replayed",
        });
        assert.equal(await store.countOperations(tenantId, runId), 5);
      },
      { limits: { maximumRetainedOperations: 4 } },
    );
  },
);

test(
  "PostgreSQL revalidates a timeout after a concurrent signal append",
  { skip: !integration },
  async () => {
    await fixture(
      async ({ pool, schema, store, runner }) => {
        await runner.start(initial);
        const concurrent = new PostgresWorkflowStoreV1(pool, { schema });
        const commit = store.compareAndSetProcessRun.bind(store);
        let appends = 0;
        store.compareAndSetProcessRun = async (input) => {
          if (input.expectedSignalCount === 0) {
            assert.equal(input.run.stageStates[0].outcome, "timed_out");
            appends++;
            await concurrent.appendSignal(
              createProcessSignalV1({
                tenantId,
                runId,
                ...signal("concurrent"),
              }),
            );
          }
          return commit(input);
        };
        const operation = { ...mutation("advance"), retainNoProgress: false };
        const { run } = await runner.advance(operation);
        assert.equal(appends, 1);
        assert.equal(run.revision, 2);
        assert.equal(run.stageStates[0].outcome, "signal_received");
        assert.equal(run.stageStates[0].consumedSignalId, "concurrent");
        const receipt = await store.getOperation(
          tenantId,
          "advance",
          operation.idempotencyKey,
        );
        assert.equal(receipt.pending, undefined);
        assert.equal((await runner.advance(operation)).disposition, "replayed");
      },
      { timeoutMs: 1_000 },
    );
  },
);
