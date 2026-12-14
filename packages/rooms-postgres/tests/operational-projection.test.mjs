import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import {
  AgentRoomOperationalEventProjector,
  InMemoryAgentRoomCoordinationStore,
  agentRoomProjectionId,
} from "@agentplat/rooms";
import {
  PostgresAgentRoomOperationalEventStore,
  PostgresAgentRoomPlanStore,
  PostgresAgentRoomProjectionCheckpointStore,
  createPostgresPool,
  rollbackConfirmation,
  rollbackMigrations,
  runMigrations,
} from "../dist/index.js";

const enabled = process.env.AGENTPLAT_POSTGRES_TEST === "1";
const coordinationProjection = "agent-room-coordination";

async function fixture(t) {
  const schema = `room_projection_${randomUUID().replaceAll("-", "")}`;
  const pool = createPostgresPool({ statement_timeout: 10_000 });
  t.after(async () => {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  assert.equal(
    (await runMigrations(pool, { schema, createSchema: true })).currentVersion,
    21,
  );
  return { pool, schema, table: (name) => `"${schema}".${name}` };
}

async function seedHandoffAndPlan({ pool, table }, scope) {
  const ids = [scope.tenantId, scope.roomId];
  await pool.query(
    `INSERT INTO ${table("rooms")} (tenant_id,id,title,goal,status,created_at,updated_at)
     VALUES ($1,$2,'Review','Review a draft','active',now(),now())`,
    ids,
  );
  await pool.query(
    `INSERT INTO ${table("participants")}
       (tenant_id,id,type,display_name,role,authority_level,created_at,updated_at)
     VALUES ($1,'worker','agent','Worker','reviewer',0,now(),now())`,
    [scope.tenantId],
  );
  await pool.query(
    `INSERT INTO ${table("room_participants")} VALUES ($1,$2,'worker',now())`,
    ids,
  );
  await pool.query(
    `INSERT INTO ${table("tasks")}
       (tenant_id,id,room_id,step_id,instruction,expected_output,expected_artifact_kind,
        action_level,status,created_at,updated_at)
     VALUES ($1,'task',$2,'review','Review','Notes','review','draft','completed',now(),now())`,
    ids,
  );
  await pool.query(
    `INSERT INTO ${table("runs")}
       (tenant_id,id,room_id,task_id,participant_id,runtime,status,started_at,lease_expires_at)
     VALUES ($1,'run',$2,'task','worker','local','completed',now(),now())`,
    ids,
  );
  await pool.query(
    `INSERT INTO ${table("room_handoffs")}
       (tenant_id,room_id,handoff_id,source_run_id,revision,status,state,created_at,updated_at)
     VALUES ($1,$2,'handoff','run',0,'proposed','{}',now(),now())`,
    ids,
  );
  await pool.query(
    `INSERT INTO ${table("room_plans")}
       (tenant_id,room_id,plan_id,plan_version,revision,status,state,created_at,updated_at)
     VALUES ($1,$2,'plan',1,0,'active','{"planId":"plan","materialized":{"review":"related"}}',now(),now()),
            ($1,$2,'other',1,0,'active','{"planId":"other","materialized":{"review":"unrelated"}}',now(),now())`,
    ids,
  );
}

test(
  "the live outbox reproduces late commit at 020 and serializes 021 writers before allocation",
  { skip: !enabled },
  async (t) => {
    const db = await fixture(t);
    const { pool, schema, table } = db;
    const events = new PostgresAgentRoomOperationalEventStore(pool, { schema });
    const checks = new PostgresAgentRoomProjectionCheckpointStore(pool, {
      schema,
    });
    const coordination = new InMemoryAgentRoomCoordinationStore();
    const projector = new AgentRoomOperationalEventProjector(
      events,
      checks,
      coordination,
      { get: async ({ handoffId }) => ({ handoffId }) },
    );
    const clientA = await pool.connect();
    const clientB = await pool.connect();
    function accept(client, scope) {
      return client.query(
        `UPDATE ${table("room_handoffs")} SET status='accepted',revision=revision+1
       WHERE tenant_id=$1 AND room_id=$2`,
        [scope.tenantId, scope.roomId],
      );
    }
    function revise(client, scope) {
      return client.query(
        `UPDATE ${table("room_plans")} SET revision=revision+1
       WHERE tenant_id=$1 AND room_id=$2 AND plan_id='plan'`,
        [scope.tenantId, scope.roomId],
      );
    }
    async function read(scope, afterSequence) {
      return events.listAfter({ ...scope, afterSequence, limit: 100 });
    }

    try {
      assert.equal(
        (
          await rollbackMigrations(pool, {
            schema,
            expectedCurrentVersion: 21,
            confirm: rollbackConfirmation(schema, 21),
            allowDataLoss: true,
          })
        ).currentVersion,
        20,
      );
      const legacy = { tenantId: "region:east", roomId: "雪" };
      await seedHandoffAndPlan(db, legacy);
      const previous = (await read(legacy, 0)).at(-1).sequence;
      await clientA.query("BEGIN");
      await accept(clientA, legacy);
      await revise(clientB, legacy);
      const high = (await read(legacy, previous)).at(-1).sequence;
      await clientA.query("COMMIT");
      assert.deepEqual(await read(legacy, high), []);
      assert.ok(
        (await read(legacy, previous)).some(
          (row) => row.sequence < high && row.eventType === "accepted",
        ),
      );
      await checks.compareAndSet({
        projectionId: "agent-room-coordination:region:east:雪",
        expectedSequence: 0,
        nextSequence: high,
      });
      assert.equal((await runMigrations(pool, { schema })).currentVersion, 21);
      assert.equal((await projector.project(legacy)).sequence, high);
      assert.equal(
        (await coordination.load(legacy.tenantId, legacy.roomId, "room:雪"))
          .items.length,
        1,
      );
      assert.equal((await projector.project(legacy)).projected, 0);

      const planStore = new PostgresAgentRoomPlanStore(pool, { schema });
      assert.deepEqual(
        (
          await planStore.listAffected(
            legacy.tenantId,
            legacy.roomId,
            "related",
          )
        ).map(({ planId }) => planId),
        ["plan"],
      );

      for (const [name, handoffFirst, rollbackFirst] of [
        ["handoff-first", true, false],
        ["plan-first", false, false],
        ["handoff-rollback", true, true],
        ["plan-rollback", false, true],
      ]) {
        const scope = { tenantId: name, roomId: "room" };
        await seedHandoffAndPlan(db, scope);
        const before = (await projector.project(scope)).sequence;
        const first = handoffFirst ? accept : revise;
        const second = handoffFirst ? revise : accept;
        await clientA.query("BEGIN");
        await first(clientA, scope);
        const pid = (await clientB.query("SELECT pg_backend_pid() AS pid"))
          .rows[0].pid;
        const secondWrite = second(clientB, scope);
        secondWrite.catch(() => {});
        let blocked = false;
        for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
          const result = await pool.query(
            "SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked",
            [pid],
          );
          blocked = result.rows[0].blocked;
          if (!blocked) await delay(10);
        }
        try {
          assert.equal(blocked, true);
          assert.deepEqual(await projector.project(scope), {
            projected: 0,
            sequence: before,
          });
          // An unrelated room can still write while the first two clients wait.
          await revise(pool, legacy);
        } finally {
          await clientA.query(rollbackFirst ? "ROLLBACK" : "COMMIT");
          await secondWrite;
        }
        const transitions = await read(scope, before);
        const expected = handoffFirst
          ? ["room_handoffs", "room_plans"]
          : ["room_plans", "room_handoffs"];
        assert.deepEqual(
          transitions.map(({ source }) => source),
          rollbackFirst ? expected.slice(1) : expected,
        );
        assert.equal(
          (await projector.project(scope)).projected,
          transitions.length,
        );
        assert.equal((await projector.project(scope)).projected, 0);
        const state = await coordination.load(
          scope.tenantId,
          scope.roomId,
          "room:room",
        );
        assert.equal(
          state?.items.length ?? 0,
          Number(!(rollbackFirst && handoffFirst)),
        );
      }
    } finally {
      await clientA.query("ROLLBACK");
      clientA.release();
      clientB.release();
    }
  },
);

test(
  "pending scope pages survive restarts, failures and new arrivals without starving older Rooms",
  { skip: !enabled },
  async (t) => {
    const { pool, schema, table } = await fixture(t);
    const outbox = table("agent_room_operational_events");
    const scopes = Array.from({ length: 2_501 }, (_, index) => ({
      tenantId: index === 2 ? 'a:\"☃' : "tenant",
      roomId: index === 3 ? "雪" : `room-${index}`,
    }));
    await pool.query(
      `INSERT INTO ${outbox} (tenant_id, room_id, source, source_id, event_type)
     SELECT tenant_id, room_id,
       CASE WHEN ordinality=1 THEN 'room_handoffs' ELSE 'room_plans' END,
       'record', CASE WHEN ordinality=1 THEN 'accepted' ELSE 'active' END
     FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS rooms(tenant_id, room_id, ordinality)
     ORDER BY ordinality`,
      [
        scopes.map(({ tenantId }) => tenantId),
        scopes.map(({ roomId }) => roomId),
      ],
    );
    let failures = 0;
    function openProjector(connectionPool) {
      const events = new PostgresAgentRoomOperationalEventStore(
        connectionPool,
        { schema },
      );
      const checkpoints = new PostgresAgentRoomProjectionCheckpointStore(
        connectionPool,
        { schema },
      );
      const projector = new AgentRoomOperationalEventProjector(
        events,
        checkpoints,
        new InMemoryAgentRoomCoordinationStore(),
        {
          get: async () => {
            failures++;
            throw new Error("fixture failure");
          },
        },
      );
      return { events, checkpoints, projector };
    }
    const first = openProjector(pool);
    await assert.rejects(
      first.projector.projectAll(),
      /Room projection page failed/,
    );
    const restartedPool = createPostgresPool({ statement_timeout: 10_000 });
    t.after(() => restartedPool.end());
    const restarted = openProjector(restartedPool);
    for (const page of [2, 3]) {
      await pool.query(
        `INSERT INTO ${outbox} (tenant_id, room_id, source, source_id, event_type)
       SELECT 'tenant', 'room-1', 'room_plans', 'active-plan', 'active' FROM generate_series(1,101)`,
      );
      if (page === 2)
        assert.equal((await restarted.projector.projectAll()).length, 1_000);
      else
        await assert.rejects(
          restarted.projector.projectAll(),
          /Room projection page failed/,
        );
    }
    assert.equal(failures, 2);
    const completed = await pool.query(
      `SELECT count(*)::int AS count FROM ${table("agent_room_projection_checkpoints")} WHERE sequence>0`,
    );
    assert.equal(completed.rows[0].count, 2_500);
    for (const scope of scopes.slice(2, 4))
      assert.ok(
        await restarted.checkpoints.load(
          agentRoomProjectionId(coordinationProjection, scope),
        ),
      );
    const gateScopes = await restarted.checkpoints.discoverPendingScopes({
      reader: restarted.events,
      projectionName: "workflow-room-gates",
      limit: 2,
    });
    assert.deepEqual(gateScopes, scopes.slice(0, 2));

    for (let page = 1; page <= 3; page++) {
      await pool.query(
        `INSERT INTO ${outbox} (tenant_id, room_id, source, source_id, event_type)
       SELECT 'tenant', 'new-' || $1 || '-' || id, 'room_plans', 'plan', 'active'
       FROM generate_series(1,12) id`,
        [String(page)],
      );
      await restarted.projector.projectAll(10).catch((error) => {
        assert.ok(error instanceof AggregateError);
        assert.deepEqual(
          error.errors.map(({ cause }) => cause.message),
          ["fixture failure"],
        );
      });
      if (page === 1) assert.equal(failures, 3);
    }
    assert.ok(failures >= 4);
    assert.ok(
      await restarted.checkpoints.load(
        agentRoomProjectionId(coordinationProjection, scopes[2]),
      ),
    );
  },
);
