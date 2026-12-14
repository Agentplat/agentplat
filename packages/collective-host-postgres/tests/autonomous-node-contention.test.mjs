import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Pool } from "pg";
import {
  PostgresAutonomousCollectiveNodeStoreV1,
  runMigrations,
} from "../dist/index.js";

const enabled = process.env.AGENTPLAT_POSTGRES_TEST === "1";
const runMatrix = process.env.AGENTPLAT_HOST_CONTENTION_MATRIX === "1";
const runtimeId = "node";
const stateDigest = `sha256:${"0".repeat(64)}`;
const command = {
  commandId: "command",
  commandDigest: `sha256:${"1".repeat(64)}`,
  commandBinding: { operation: "synthetic-effect" },
};

function newPool(max) {
  return new Pool({
    connectionString: process.env.DATABASE_URL,
    max,
    connectionTimeoutMillis: 30_000,
    options: "-c statement_timeout=10000",
  });
}

function makeStore(pool, schema, scopeId) {
  return new PostgresAutonomousCollectiveNodeStoreV1(pool, { schema, scopeId });
}

async function initialize(store) {
  assert.equal(
    await store.save(
      {
        runtimeId,
        revision: 0,
        logicalTimeHighWaterMs: 100,
        stateDigest,
      },
      null,
    ),
    true,
  );
  const original = await store.reserveAdvance({
    runtimeId,
    expectedRevision: 0,
    requestedLogicalTimeMs: 100,
    holderId: "original",
    leaseDurationMs: 10,
  });
  assert.ok(original);
  return original;
}

function takeOver(store) {
  return store.reserveAdvance({
    runtimeId,
    expectedRevision: 0,
    requestedLogicalTimeMs: 111,
    holderId: "successor",
    leaseDurationMs: 10,
  });
}

function instrumentPool(pool, measures, onConnect = () => {}) {
  return {
    async connect() {
      const requestedAt = performance.now();
      const client = await pool.connect();
      measures.connect.push(performance.now() - requestedAt);
      onConnect(client.processID);
      let lockedAt;
      let isDispatch = false;
      return {
        async query(sql, values) {
          const result = await client.query(sql, values);
          if (
            /FROM .*collective_host_autonomous_node_advances[\s\S]*FOR UPDATE/u.test(
              sql,
            )
          ) {
            lockedAt = performance.now();
          }
          if (/SELECT command_digest, status, result\s+FROM/u.test(sql)) {
            isDispatch = true;
          }
          if (isDispatch && (sql === "COMMIT" || sql === "ROLLBACK")) {
            measures.dispatchLock.push(performance.now() - lockedAt);
          }
          return result;
        },
        release: () => client.release(),
      };
    },
  };
}

test(
  "a bounded uncertain command blocks takeover until it exits, then the successor reconciles",
  {
    skip: !enabled,
    timeout: 12_000,
  },
  async (t) => {
    const pool = newPool(2);
    const successorPool = newPool(1);
    const schema = `host_relay_${crypto.randomUUID().replaceAll("-", "")}`;
    const scopeId = "scope-relay";
    const measures = { connect: [], dispatchLock: [] };
    const started = Promise.withResolvers();
    const waiter = Promise.withResolvers();
    const deadline = new AbortController();
    let receipt;
    let effects = 0;
    let reconciliations = 0;
    let originalCommand;
    let takeover;
    try {
      await runMigrations(pool, { schema, createSchema: true });
      const originalStore = makeStore(
        instrumentPool(pool, measures),
        schema,
        scopeId,
      );
      const successorStore = makeStore(
        instrumentPool(successorPool, measures, waiter.resolve),
        schema,
        scopeId,
      );
      const reservation = await initialize(makeStore(pool, schema, scopeId));
      originalCommand = assert.rejects(
        originalStore.runAdvanceCommand({
          ...command,
          reservation,
          recovery: "reconcile",
          reconcile: () =>
            assert.fail("the first attempt has no pending command"),
          async effect() {
            effects += 1;
            receipt = { accepted: true };
            started.resolve();
            // The local port applied its effect, but its caller loses the reply.
            await delay(60_000, undefined, { signal: deadline.signal });
            assert.fail("the local port exceeded its deadline");
          },
        }),
        { name: "AbortError" },
      );
      await Promise.race([
        started.promise,
        originalCommand.then(() =>
          assert.fail("the command ended before dispatch"),
        ),
      ]);
      const requestedAt = performance.now();
      takeover = takeOver(successorStore);
      const waiterPid = await waiter.promise;
      let blocked = false;
      for (let attempt = 0; attempt < 200 && !blocked; attempt += 1) {
        const {
          rows: [row],
        } = await pool.query(
          "SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked",
          [waiterPid],
        );
        blocked = row.blocked;
        if (!blocked) await delay(5);
      }
      assert.equal(blocked, true);
      await delay(25);
      deadline.abort();
      await originalCommand;
      const successor = await takeover;
      t.diagnostic(
        `interrupted dispatch lock ${Math.round(measures.dispatchLock[0])} ms, takeover ${Math.round(performance.now() - requestedAt)} ms`,
      );
      assert.equal(successor.fence, reservation.fence + 1);
      assert.equal(
        successor.canonicalLogicalTimeMs,
        reservation.canonicalLogicalTimeMs,
      );
      assert.equal(successor.advanceId, reservation.advanceId);
      const recovery = {
        ...command,
        recovery: "reconcile",
        async reconcile() {
          reconciliations += 1;
          return { found: true, value: receipt };
        },
        effect: () =>
          assert.fail("a recorded effect must not be invoked again"),
      };
      await assert.rejects(
        originalStore.runAdvanceCommand({ ...recovery, reservation }),
        /fence is stale/u,
      );
      assert.equal(reconciliations, 0);
      assert.deepEqual(
        await successorStore.runAdvanceCommand({
          ...recovery,
          reservation: successor,
        }),
        receipt,
      );
      assert.equal(reconciliations, 1);
      assert.equal(effects, 1);
    } finally {
      deadline.abort();
      await Promise.allSettled([originalCommand, takeover]);
      await successorPool.end();
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await pool.end();
    }
  },
);

function percentile(samples, quantile) {
  const sorted = [...samples].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(sorted.length * quantile) - 1]);
}

async function measureContention(
  schema,
  { poolSize, scopes, effectMs, isolated },
) {
  const dispatchCapacity = poolSize - Number(isolated);
  const dispatchPool = newPool(dispatchCapacity);
  const controlPool = isolated ? newPool(1) : dispatchPool;
  const measures = { connect: [], dispatchLock: [] };
  const dispatch = instrumentPool(dispatchPool, measures);
  const ready = Promise.withResolvers();
  const entered = [];
  const commands = [];
  try {
    for (let index = 0; index < scopes; index += 1) {
      const scopeId = `scope-${poolSize}-${scopes}-${effectMs}-${isolated}-${index}`;
      const store = makeStore(dispatch, schema, scopeId);
      const reservation = await initialize(
        makeStore(controlPool, schema, scopeId),
      );
      commands.push({ store, scopeId, reservation });
    }
    const running = Promise.all(
      commands.map(({ store, scopeId, reservation }) =>
        store.runAdvanceCommand({
          ...command,
          reservation,
          recovery: "repeatable",
          async effect() {
            entered.push(scopeId);
            if (entered.length === Math.min(scopes, dispatchCapacity))
              ready.resolve();
            await delay(effectMs);
            return scopeId;
          },
        }),
      ),
    );
    try {
      await Promise.race([
        ready.promise,
        running.then(() => assert.fail("the effect load never started")),
      ]);
      const startedAt = performance.now();
      const probe = await controlPool.connect();
      const probeWaitMs = Math.round(performance.now() - startedAt);
      probe.release();
      const takeoverStartedAt = performance.now();
      const successor = await takeOver(
        makeStore(controlPool, schema, entered[0]),
      );
      const takeoverMs = Math.round(performance.now() - takeoverStartedAt);
      assert.equal(successor.fence, 2);
      assert.deepEqual(
        await running,
        commands.map(({ scopeId }) => scopeId),
      );
      assert.equal(measures.dispatchLock.length, scopes);
      return {
        connectP95Ms: percentile(measures.connect, 0.95),
        lockP95Ms: percentile(measures.dispatchLock, 0.95),
        probeWaitMs,
        takeoverMs,
        probeAndTakeoverMs: probeWaitMs + takeoverMs,
      };
    } finally {
      await running.catch(() => undefined);
    }
  } finally {
    if (isolated) await controlPool.end();
    await dispatchPool.end();
  }
}

test(
  "measure scoped dispatch contention with shared and reserved control connections",
  {
    skip: !enabled || !runMatrix,
    timeout: 110_000,
  },
  async (t) => {
    const pool = newPool(1);
    const schema = `host_contention_${crypto.randomUUID().replaceAll("-", "")}`;
    try {
      await runMigrations(pool, { schema, createSchema: true });
      for (const poolSize of [4, 16]) {
        for (const scopes of [1, 32]) {
          for (const effectMs of [10, 250, 2_000]) {
            for (const isolated of [false, true]) {
              const profile = { poolSize, scopes, effectMs, isolated };
              const measured = await measureContention(schema, profile);
              t.diagnostic(JSON.stringify({ ...profile, ...measured }));
            }
          }
        }
      }
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await pool.end();
    }
  },
);
