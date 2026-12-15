import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { RoomService } from "@agentplat/rooms";
import {
  PostgresRoomRepository,
  createPostgresPool,
  runMigrations,
} from "@agentplat/rooms-postgres";

assert.equal(
  process.env.AGENTPLAT_POSTGRES_TEST,
  "1",
  "Use a disposable PostgreSQL database",
);
const tenant = "synthetic",
  room = "review",
  at = "2026-12-15T00:00:00Z";
const pool = createPostgresPool({ max: 5, statement_timeout: 15000 });
const samples = 21;
const p95 = (values) =>
  values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];

// Keep the blocker and observer out of both the query counts and the latency sample.
async function blockedRun(schema, run) {
  const blocker = await pool.connect();
  let pending;
  try {
    await blocker.query("BEGIN");
    const { rowCount } = await blocker.query(
      `SELECT id FROM "${schema}".rooms WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
      [tenant, room],
    );
    assert.equal(rowCount, 1);
    pending = run();
    pending.catch(() => {}); // Await the original result after releasing the lock.
    const started = performance.now();
    while (performance.now() - started < 5000) {
      const { rows } = await pool.query(
        `
        SELECT EXTRACT(EPOCH FROM clock_timestamp() - waitstart) * 1000 AS ms
        FROM pg_locks WHERE NOT granted AND waitstart IS NOT NULL
          AND $1 = ANY(pg_blocking_pids(pid))`,
        [blocker.processID],
      );
      if (rows.length && Number(rows[0].ms) >= 20) return Number(rows[0].ms);
      await delay(2);
    }
    assert.fail("The task did not wait for the held Room lock");
  } finally {
    try {
      await blocker.query("ROLLBACK");
    } finally {
      blocker.release();
      await pending;
    }
  }
}

async function measure(history, projected) {
  const schema = "room_cost_" + randomUUID().replaceAll("-", "");
  let capture,
    id = 0;
  const results = [],
    inputs = [];
  const measured = {
    query: pool.query.bind(pool),
    async connect() {
      const client = await pool.connect();
      return {
        release: () => client.release(),
        async query(sql, values) {
          const result = await client.query(sql, values);
          if (capture && result.command === "SELECT") capture.push(result.rows);
          return result;
        },
      };
    },
  };
  try {
    await runMigrations(pool, { schema, createSchema: true });
    const repository = new PostgresRoomRepository(measured, { schema });
    if (!projected) {
      const transaction = repository.transaction.bind(repository);
      repository.transaction = (tenantId, work) =>
        transaction(tenantId, (tx) => {
          // Exercise the public fallback when optional projection ports are absent.
          tx.getTaskClaimState = undefined;
          tx.getRoomRun = undefined;
          return work(tx);
        });
    }
    const service = new RoomService({
      repository,
      idGenerator: () => "sample-" + ++id,
      clock: () => new Date(at),
      runtime: {
        async run(_, request) {
          inputs.push(request.input);
          return { status: "completed", output: "Reviewed" };
        },
      },
    });
    await service.createRoom(tenant, {
      id: room,
      title: "Review",
      goal: "Check a note",
    });
    const agent = await service.addParticipant(tenant, room, {
      type: "agent",
      role: "writer",
      displayName: "Writer",
      runtime: { platform: "mock" },
    });
    const artifact = await service.createArtifact(tenant, room, {
      title: "Source",
      type: "note",
      content: "current",
    });
    await pool.query(
      `INSERT INTO "${schema}".events(tenant_id,id,room_id,type,source,occurred_at)
      SELECT $1,'seed-' || n,$2,'message_sent','test',$3 FROM generate_series(1,$4::int) n`,
      [tenant, room, at, history],
    );
    await pool.query(
      `INSERT INTO "${schema}".artifact_versions(tenant_id,id,artifact_id,version,content,content_type,created_at)
      SELECT $1,'version-' || n,$2,n+1,'"current"'::jsonb,'text/plain',$3 FROM generate_series(1,$4::int) n`,
      [tenant, artifact.id, at, history],
    );
    await pool.query(
      `UPDATE "${schema}".artifacts SET current_version=$1 WHERE tenant_id=$2 AND id=$3`,
      [history + 1, tenant, artifact.id],
    );
    const observations = [];
    let lockWaitMs;
    for (let i = -1; i <= samples; i++) {
      const task = await service.createTask(tenant, room, {
        stepId: "step-" + i,
        assignedParticipantId: agent.id,
        instruction: "Write",
        expectedOutput: "Note",
        expectedArtifactKind: "note",
      });
      const run = async () =>
        results.push(
          await service.runTask(tenant, room, task.id, {
            onStarted: async () => {},
          }),
        );
      if (i === samples) {
        lockWaitMs = await blockedRun(schema, run);
        continue;
      }
      capture = [];
      const start = performance.now();
      await run();
      const ms = performance.now() - start;
      if (i >= 0)
        observations.push({
          ms,
          queries: capture.length,
          rows: capture.reduce((n, r) => n + r.length, 0),
          jsonBytes: capture.reduce(
            (n, r) => n + Buffer.byteLength(JSON.stringify(r)),
            0,
          ),
        });
      capture = undefined;
    }
    const state = await repository.getRoomState(tenant, room);
    assert.equal(state.runs.length, samples + 2);
    assert.equal(inputs.length, samples + 2);
    assert.ok(observations.every((x) => x.queries > 0 && x.rows > 0));
    const metrics = Object.fromEntries(
      Object.keys(observations[0]).map((k) => [
        k,
        p95(observations.map((o) => o[k])),
      ]),
    );
    return {
      metrics: { ...metrics, lockWaitMs },
      receipts: {
        results,
        inputs,
        runs: state.runs,
        tasks: state.tasks,
        snapshots: state.contextSnapshots,
      },
    };
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  }
}

try {
  const rows = [];
  for (const history of [0, 1000, 10000]) {
    const baseline = await measure(history, false);
    const projected = await measure(history, true);
    assert.deepEqual(projected.receipts, baseline.receipts);
    assert.ok(projected.metrics.jsonBytes < baseline.metrics.jsonBytes);
    rows.push({
      history,
      baseline: baseline.metrics,
      projected: projected.metrics,
    });
  }
  console.log(JSON.stringify({ samples, rows }, null, 2));
} finally {
  await pool.end();
}
