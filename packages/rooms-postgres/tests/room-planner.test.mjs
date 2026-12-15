import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createAgentRoomPlanner,
  RoomService,
  RoomPlannerCallError,
  AgentRoomPlannerBridge,
  HumanContributionCoordinator,
  InMemoryHumanContributionStore,
} from "@agentplat/rooms";
import {
  createPostgresPool,
  runMigrations,
  PostgresRoomRepository,
  PostgresRoomPlannerStore,
  PostgresRoomPlannerCallResults,
  PostgresAgentRoomPlanStore,
} from "../dist/index.js";
test(
  "Postgres Planner CAS, history, result receipts and restart isolation",
  { skip: process.env.AGENTPLAT_POSTGRES_TEST !== "1" },
  async () => {
    const schema = `planner_${randomUUID().replaceAll("-", "")}`,
      pool = createPostgresPool();
    try {
      await runMigrations(pool, { schema, createSchema: true });
      const rooms = new RoomService({
        repository: new PostgresRoomRepository(pool, { schema }),
      });
      const room = await rooms.createRoom("t", {
          title: "Planner",
          goal: "Verify",
        }),
        scope = { tenantId: "t", roomId: room.id };
      const message = {
        id: "nonce",
        idempotent: true,
        role: "human",
        content: "Research once",
        metadata: { b: 2, a: 1 },
      };
      const sent = await Promise.all([
        rooms.sendMessage("t", room.id, message),
        rooms.sendMessage("t", room.id, message),
      ]);
      assert.deepEqual(sent[0], sent[1]);
      const reopenedRooms = new RoomService({
        repository: new PostgresRoomRepository(pool, { schema }),
      });
      assert.deepEqual(
        await reopenedRooms.sendMessage("t", room.id, {
          ...message,
          metadata: { a: 1, b: 2 },
        }),
        sent[0],
      );
      await assert.rejects(
        reopenedRooms.sendMessage("t", room.id, {
          ...message,
          content: "Changed",
        }),
        (e) => e.code === "CONFLICT",
      );
      assert.equal(
        (await reopenedRooms.listEvents("t", room.id)).filter(
          (e) => e.type === "message_created",
        ).length,
        1,
      );
      const store = new PostgresRoomPlannerStore(pool, { schema });
      const planner = createAgentRoomPlanner({
        store,
        reservationMicros: { reason: 10, task: 10, review: 10, direct: 10 },
        authorize: async () => {},
        reasoner: {
          propose: async () => {
            throw Error();
          },
        },
        resolveEvent: async (_, id) => ({
          id,
          kind: "message",
          actorId: "owner",
          content: "Research with evidence",
        }),
        context: async () => ({}),
        route: async () => [],
        execute: async () => {
          throw Error();
        },
        verify: async () => {
          throw Error();
        },
        deliver: async () => {},
      });
      await planner.configure(scope, {
        mode: "observe",
        budgetLimitMicros: 100,
      });
      const current = await store.load(scope);
      const attempts = await Promise.all([
        store.compareAndSet(0, {
          ...current,
          revision: 1,
          budgetLimitMicros: 120,
        }),
        store.compareAndSet(0, {
          ...current,
          revision: 1,
          budgetLimitMicros: 150,
        }),
      ]);
      assert.equal(attempts.filter(Boolean).length, 1);
      assert.equal(
        (await pool.query(`SELECT * FROM "${schema}".room_planner_history`))
          .rowCount,
        2,
      );
      const receipts = new PostgresRoomPlannerCallResults(pool, { schema });
      await receipts.put(scope, "op", { usage: { costMicros: 1 } });
      await receipts.put(scope, "op", { usage: { costMicros: 1 } });
      await assert.rejects(
        receipts.put(scope, "op", { usage: { costMicros: 2 } }),
      );
      assert.deepEqual(
        await new PostgresRoomPlannerCallResults(pool, { schema }).get(
          scope,
          "op",
        ),
        { usage: { costMicros: 1 } },
      );
      assert.equal(
        await store.load({ ...scope, tenantId: "other" }),
        undefined,
      );
      await planner.acceptEvent(scope, "event");
      await planner.acceptEvent(scope, "event");
      assert.equal((await planner.get(scope)).events.length, 1);
      const agent = await rooms.addParticipant("t", room.id, {
        type: "agent",
        displayName: "Researcher",
        role: "researcher",
        runtime: { platform: "mock" },
      });
      const bridge = new AgentRoomPlannerBridge(
        new PostgresAgentRoomPlanStore(pool, { schema }),
        rooms,
        new HumanContributionCoordinator(
          rooms,
          new InMemoryHumanContributionStore(),
        ),
        {
          propose: async () => {
            throw Error("unused");
          },
        },
      );
      const input = {
        ...scope,
        planId: "p1",
        taskIdentityPrefix: "goal",
        objective: "Research",
        steps: [
          {
            stepId: "draft",
            kind: "agent_task",
            participantId: agent.id,
            instruction: "Research",
            expectedOutput: "Report",
            expectedArtifactKind: "report",
            actionLevel: "read",
          },
        ],
      };
      const plan = await bridge.create(input);
      await bridge.create({
        ...input,
        steps: input.steps.map((step) =>
          Object.fromEntries(Object.entries(step).reverse()),
        ),
      });
      await bridge.materialize({
        ...scope,
        planId: "p1",
        expectedRevision: plan.revision,
      });
      await assert.rejects(
        bridge.create({ ...input, objective: "A different objective" }),
        /already exists/,
      );
      assert.equal((await rooms.getRoomState("t", room.id)).tasks.length, 1);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  },
);

test(
  "pending pages advance busy Rooms under overlapping worker sweeps",
  { skip: process.env.AGENTPLAT_POSTGRES_TEST !== "1" },
  async (t) => {
    const schema = `planner_${randomUUID().replaceAll("-", "")}`;
    const pool = createPostgresPool();
    try {
      await runMigrations(pool, { schema, createSchema: true });
      const rooms = new RoomService({
        repository: new PostgresRoomRepository(pool, { schema }),
      });
      const store = new PostgresRoomPlannerStore(pool, { schema });
      const now = new Date("2026-10-15T00:00:00Z");
      const usage = { costMicros: 1, inputTokens: 1, outputTokens: 1 };
      const ports = {
        store,
        clock: () => now,
        authorize: async () => {},
        reservationMicros: { reason: 10, task: 10, review: 10, direct: 10 },
        resolveEvent: async (_, id) => ({
          id,
          kind: "message",
          actorId: "owner",
          content: "Synthetic work",
          ...(id === "direct" ? { targetParticipantIds: ["agent"] } : {}),
        }),
        route: async (_, event) => event.targetParticipantIds ?? [],
        context: async () => ({}),
        reasoner: {
          propose: async ({ event, feedback }) => {
            if (event.id === "retry" && !feedback?.length)
              throw new RoomPlannerCallError("Try again", usage, true);
            return {
              proposal: { kind: "respond", content: "Complete" },
              usage,
            };
          },
        },
        execute: async () => ({
          result: { kind: "result", content: "Complete", evidence: [] },
          usage,
        }),
        verify: async () => assert.fail("No work requires verification"),
        deliver: async () => {},
      };
      const workers = [
        createAgentRoomPlanner(ports),
        createAgentRoomPlanner(ports),
      ];
      const makeRoom = async (tenantId, mode = "execute") => {
        const room = await rooms.createRoom(tenantId, {
          title: "Planner",
          goal: "Verify",
        });
        const scope = { tenantId, roomId: room.id };
        await workers[0].configure(scope, { mode, budgetLimitMicros: 100 });
        return scope;
      };
      const first = await makeRoom("a");
      await makeRoom("b");
      const second = await makeRoom("c");
      const delayed = await makeRoom("d", "drain");
      const delayedState = await store.load(delayed);
      delayedState.notifications.push({
        id: "later",
        content: "Deferred",
        delivered: false,
        deliveryRetry: {
          failures: 1,
          nextAttemptAt: "2026-10-15T00:00:01.000Z",
          lastFailure: "delivery",
        },
      });
      assert.ok(await store.compareAndSet(0, { ...delayedState, revision: 1 }));
      await workers[0].acceptEvent(first, "message");
      await workers[0].acceptEvent(second, "direct");
      assert.equal((await store.list()).length, 4);
      assert.deepEqual(await store.listPending({ limit: 1, now }), [first]);
      assert.deepEqual(
        await store.listPending({ after: first, limit: 1, now }),
        [second],
      );
      assert.deepEqual(
        await store.listPending({ after: second, limit: 1, now }),
        [],
      );
      assert.deepEqual(
        await store.listPending({
          after: second,
          limit: 1,
          now: new Date(+now + 1_000),
        }),
        [delayed],
      );

      async function sweep(worker) {
        let after;
        for (;;) {
          const [scope] = await store.listPending({ after, limit: 1, now });
          if (!scope) return;
          await worker.runOnce(scope);
          after = scope;
        }
      }
      let collisions = 0;
      let attempts = 0;
      const compareAndSet = store.compareAndSet.bind(store);
      store.compareAndSet = async (...args) => {
        attempts++;
        const saved = await compareAndSet(...args);
        if (!saved) collisions++;
        return saved;
      };
      for (let pass = 0; pass < 2; pass++)
        await Promise.all(workers.map(sweep));
      t.diagnostic(
        `${collisions} failed CAS writes across ${attempts} attempts in overlapping sweeps`,
      );
      for (const scope of [first, second]) {
        const state = await store.load(scope);
        assert.equal(state.operations.length, 1);
        assert.ok(state.notifications[0].delivered);
      }
      assert.deepEqual(await store.listPending({ limit: 3, now }), []);

      // The same tenant has several busy Rooms. Snapshot progress after each
      // pair of overlapping walks, without assuming a particular CAS winner.
      const busy = await Promise.all(
        Array.from({ length: 6 }, () => makeRoom("busy")),
      );
      const rounds = 5;
      const conflicts = new Map(busy.map(({ roomId }) => [roomId, 0]));
      store.compareAndSet = async (revision, state) => {
        const saved = await compareAndSet(revision, state);
        if (!saved && conflicts.has(state.roomId))
          conflicts.set(state.roomId, conflicts.get(state.roomId) + 1);
        return saved;
      };
      for (let round = 1; round <= rounds; round++) {
        for (const scope of busy)
          await workers[0].acceptEvent(scope, "round-" + round);
        await Promise.all(workers.map(sweep));
        for (const scope of busy) {
          const state = await store.load(scope);
          assert.equal(state.operations.length, round);
          assert.equal(state.operations.at(-1).eventId, "round-" + round);
        }
      }
      await Promise.all(workers.map(sweep));
      for (const scope of busy) {
        const state = await store.load(scope);
        assert.equal(state.notifications.length, rounds);
        assert.ok(state.notifications.every((n) => n.delivered));
      }
      assert.deepEqual(await store.listPending({ limit: 1, now }), []);
      const failures = [...conflicts.values()];
      const perOperation =
        failures.reduce((a, b) => a + b, 0) / (busy.length * rounds);
      t.diagnostic(
        `${busy.length} Rooms x ${rounds} operations. Failed CAS per operation: ${perOperation}. Conflicts per Room: ${failures.join(", ")}`,
      );
      store.compareAndSet = compareAndSet;

      await workers[0].acceptEvent(first, "retry");
      await workers[0].runOnce(first);
      assert.deepEqual(await store.listPending({ limit: 3, now }), [first]);
      await workers[0].runOnce(first);
      await workers[0].runOnce(first);
      assert.equal(
        (await store.load(first)).operations.filter(
          ({ eventId }) => eventId === "retry",
        ).length,
        2,
      );
      assert.deepEqual(await store.listPending({ limit: 3, now }), []);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  },
);
