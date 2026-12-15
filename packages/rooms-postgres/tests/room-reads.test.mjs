import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { BoundedContextBuilder, RoomService, roomEventPage } from "@agentplat/rooms";
import {
  createPostgresPool,
  PostgresRoomRepository,
  runMigrations,
} from "@agentplat/rooms-postgres";

const enabled = process.env.AGENTPLAT_POSTGRES_TEST === "1";
const at = "2026-07-14T12:00:00.000Z";

async function fixture(t) {
  const pool = createPostgresPool();
  const schema = `rooms_reads_${randomUUID().replaceAll("-", "")}`;
  t.after(async () => {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await pool.end();
    }
  });
  await runMigrations(pool, { schema, createSchema: true });
  return { pool, schema, repository: new PostgresRoomRepository(pool, { schema }) };
}

test("PostgreSQL event pages resume legacy cursors and bound sequence reads", {
  skip: !enabled,
}, async (t) => {
  const { pool, schema } = await fixture(t);
  const pageReads = [];
  const observedPool = {
    connect: pool.connect.bind(pool),
    async query(sql, values) {
      const result = await pool.query(sql, values);
      if (sql.includes(`FROM "${schema}".events`)) pageReads.push(result.rowCount);
      return result;
    },
  };
  const repository = new PostgresRoomRepository(observedPool, { schema });
  const service = new RoomService({ repository });
  for (const tenant of ["tenant-a", "tenant-b"]) {
    await service.createRoom(tenant, { id: "room", title: "Room", goal: "Read events" });
  }
  await pool.query(`
    INSERT INTO "${schema}".events (tenant_id, id, room_id, type, source, occurred_at)
    SELECT tenant, 'seed-' || n, 'room', 'message_sent', 'test', $1
    FROM generate_series(1, 1025) n
    CROSS JOIN (VALUES ('tenant-a'), ('tenant-b')) tenants(tenant)
    ORDER BY n, tenant`, [at]);

  const history = await service.listEvents("tenant-a", "room");
  const limit = 17;
  const legacy = roomEventPage("room", history, { limit });
  let cursor = legacy.nextCursor;
  const seen = [...legacy.events];
  pageReads.length = 0;
  let hasMore;
  do {
    const page = await service.listEventPage("tenant-a", "room", { cursor, limit });
    seen.push(...page.events);
    cursor = page.nextCursor;
    hasMore = page.hasMore;
  } while (hasMore && seen.length < history.length + limit);
  assert.equal(seen.length, history.length);
  for (const [index, event] of seen.entries()) {
    assert.deepEqual(event, history[index]);
  }
  assert.equal(pageReads[0], 1);
  assert.equal(pageReads.length, 1 + Math.ceil((history.length - limit) / limit));
  assert.ok(pageReads.every((count) => count <= limit + 1));
  assert.ok(pageReads.includes(limit + 1));
  assert.deepEqual(await service.listEventPage("tenant-a", "room", { cursor }), {
    events: [], nextCursor: cursor, hasMore: false,
  });
  for (const [tenant, invalid] of [
    ["tenant-b", cursor],
    ["tenant-a", "v1:room:99999"],
    ["tenant-a", "v2:tenant-a:room:9223372036854775808"],
    ["tenant-a", "v1:other-room:1"],
  ]) {
    await assert.rejects(
      service.listEventPage(tenant, "room", { cursor: invalid }),
      { code: "VALIDATION_ERROR" },
    );
  }

  const append = (transaction, id) => transaction.appendEvent({
    id, tenantId: "tenant-a", roomId: "room", type: "message_sent",
    source: "test", payload: {}, occurredAt: at,
  });
  const first = await pool.connect();
  let second;
  try {
    // Hold the transaction that assigns the smaller sequence open.
    await first.query("BEGIN");
    await first.query(`SELECT id FROM "${schema}".rooms
      WHERE tenant_id = 'tenant-a' AND id = 'room' FOR NO KEY UPDATE`);
    await first.query(`INSERT INTO "${schema}".events
      (tenant_id, id, room_id, type, source, occurred_at)
      VALUES ('tenant-a', 'first', 'room', 'message_sent', 'test', $1)`, [at]);
    second = repository.transaction("tenant-a", (tx) => append(tx, "second"));

    let blocked = false;
    for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
      const { rows } = await pool.query(
        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))) AS blocked",
        [first.processID],
      );
      blocked = rows[0].blocked;
      if (!blocked) await delay(10);
    }
    assert.equal(blocked, true);
    assert.deepEqual((await service.listEventPage("tenant-a", "room", { cursor })).events, []);
    await first.query("COMMIT");
    await second;
    assert.deepEqual(
      (await service.listEventPage("tenant-a", "room", { cursor })).events.map(({ id }) => id),
      ["first", "second"],
    );
  } finally {
    await first.query("ROLLBACK").finally(() => first.release());
    await second;
  }
});

test("PostgreSQL task projections preserve decisions, context and durable receipts", {
  skip: !enabled,
}, async (t) => {
  const runScenario = async (useProjection) => {
    const { repository } = await fixture(t);
    let id = 0;
    let runningDefaultTask = false;
    let runReads = 0;
    const inputs = [];
    const builder = new BoundedContextBuilder({
      selectContext: (state, task) => {
        assert.ok(state.events.length > 0);
        assert.equal(state.artifacts.find((artifact) => artifact.id === draft.id).versions.length, 2);
        return { scope: "thread", threadId: task.threadId };
      },
    });
    const service = new RoomService({
      repository: {
        conversationVersion: repository.conversationVersion,
        getMessage: repository.getMessage.bind(repository),
        getRoomState: repository.getRoomState.bind(repository),
        transaction: (tenant, work) => repository.transaction(tenant, (tx) =>
          work(new Proxy(tx, {
            get(target, key) {
              if (!useProjection && (key === "getTaskClaimState" || key === "getRoomRun")) {
                return undefined;
              }
              if (useProjection && runningDefaultTask && key === "getRoomState") {
                assert.fail("The default task path must not read the Room aggregate");
              }
              if (useProjection && runningDefaultTask && key === "getRoomRun") {
                return (...args) => {
                  runReads += 1;
                  return target.getRoomRun(...args);
                };
              }
              return Reflect.get(target, key);
            },
          })),
        ),
      },
      clock: () => new Date(at),
      idGenerator: () => `record-${++id}`,
      runtime: {
        async run(_agent, request) {
          inputs.push(request.input);
          if (inputs.length > 1) return { status: "failed", errorMessage: "Synthetic failure" };
          return { status: "completed", output: "Synthetic result" };
        },
      },
    });

    const tenant = "tenant";
    const room = await service.createRoom(tenant, { title: "Room", goal: "Prepare a note" });
    async function runDefaultTask(taskId, hooks, expectedRunReads = 0) {
      runningDefaultTask = true;
      runReads = 0;
      try {
        return await service.runTask(tenant, room.id, taskId, hooks);
      } finally {
        runningDefaultTask = false;
        if (useProjection) assert.equal(runReads, expectedRunReads);
      }
    }
    const agent = await service.addParticipant(tenant, room.id, {
      type: "agent", displayName: "Writer", role: "writer", runtime: { platform: "mock" },
    });
    const human = await service.addParticipant(tenant, room.id, {
      type: "human", displayName: "Owner", role: "owner", permissions: ["*"], authorityLevel: 10,
    });
    const root = await service.sendMessage(tenant, room.id, {
      role: "human", authorParticipantId: human.id, content: "Thread root",
    });
    const draft = await service.createArtifact(tenant, room.id, {
      title: "Input", type: "note", content: "old",
      provenance: { sourceMessageIds: [root.id] },
    });
    await service.createArtifactVersion(tenant, room.id, draft.id, { content: "current" });
    const taskInput = {
      assignedParticipantId: agent.id, threadId: root.id, replyToMessageId: root.id,
      instruction: "Write the note", expectedOutput: "Note", expectedArtifactKind: "note",
    };
    const dependency = await service.createTask(tenant, room.id, { ...taskInput, stepId: "dependency" });
    const task = await service.createTask(tenant, room.id, {
      ...taskInput, stepId: "main", dependencies: [dependency.id], approvalRequired: true,
    });
    await assert.rejects(runDefaultTask(task.id), {
      code: "CONFLICT", message: /missing or not completed/,
    });
    await repository.transaction(tenant, (tx) => tx.updateTask({
      ...dependency, status: "completed", completedAt: at,
    }));
    await assert.rejects(runDefaultTask(task.id), {
      code: "FORBIDDEN", message: /requires a granted approval/,
    });
    const approval = await service.requestApproval(tenant, room.id, {
      targetType: "task", targetId: task.id, action: "task.run.execute", requestedBy: agent.id,
    });
    await service.resolveApproval(tenant, approval.id, "approved", { decidedBy: human.id });
    const completed = await runDefaultTask(task.id, {
      onStarted: async () => {},
    }, 3);

    const custom = new RoomService({
      repository, contextBuilder: builder, clock: () => new Date(at),
      idGenerator: () => `record-${++id}`,
      runtime: { async run() { return { status: "completed", output: "Custom result" }; } },
    });
    const failing = await service.createTask(tenant, room.id, { ...taskInput, stepId: "failing" });
    await assert.rejects(runDefaultTask(failing.id, undefined, 2), /Synthetic failure/);
    await custom.runTask(tenant, room.id, failing.id);
    const state = await repository.getRoomState(tenant, room.id);
    const snapshot = state.contextSnapshots.find(({ runId }) => runId === completed.id);
    assert.equal(snapshot.context.artifacts.find(({ id }) => id === draft.id).content, "current");
    const versions = state.artifacts.find(({ id }) => id === draft.id).versions;
    assert.deepEqual(versions.map(({ content }) => content), ["old", "current"]);
    assert.ok(state.events.some(({ type }) => type === "task_run_failed"));
    return { completed, inputs, state };
  };

  assert.deepEqual(await runScenario(true), await runScenario(false));
});
