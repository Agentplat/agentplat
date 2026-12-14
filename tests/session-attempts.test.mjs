import assert from "node:assert/strict";
import test from "node:test";
import { eventRecordDigestV1 } from "@agentplat/events";
import {
  createSessionSharedBudgetV1,
  InMemorySharedBudgetStoreV1,
  SharedBudgetServiceV1,
} from "@agentplat/rooms";
import {
  createMultiAgentSession,
  createSessionEventReducer,
} from "@agentplat/sessions";

const speaker = (id) => ({
  id,
  name: id,
  instructions: "Respond.",
  platform: "primary",
});
const tenant = { tenantId: "tenant" };

function session(stream, options = {}) {
  let nextId = 0;
  return createMultiAgentSession({
    runtime: { stream },
    tenant,
    speakers: [speaker("first"), speaker("second")],
    fallbackPlatform: "backup",
    maxRounds: 1,
    idGenerator: () => `id-${++nextId}`,
    ...options,
  });
}

test("the fallback replaces only the failed attempt in live and legacy replay", async () => {
  const providerRuns = [];
  const events = [];
  const run = session(async function* (agent, _input, context) {
    providerRuns.push(context.runId);
    if (agent.platform === "primary") {
      yield { type: "token", content: "discard" };
      yield { type: "failed", content: "interrupted" };
      return;
    }
    yield { type: "token", content: "re" };
    yield { type: "token", content: "placement" };
    yield { type: "completed", content: "replacement" };
  });
  for await (const event of run.stream({ input: "Synthetic request." }))
    events.push(event);
  assert.deepEqual(providerRuns, ["id-2", "id-3", "id-4"]);
  for (const legacy of [false, true]) {
    const reducer = createSessionEventReducer();
    let state = reducer.initialState;
    const snapshots = [];
    let oldToken;
    for (const event of events.filter(
      ({ payload }) => payload.turn === 1 && payload.turnId,
    )) {
      const replayed = structuredClone(event);
      if (legacy) delete replayed.payload.attemptId;
      state = reducer.reduce(state, replayed);
      if (event.type === "token" && !oldToken) oldToken = replayed;
      if (event.type === "provider_fallback" && !legacy) {
        state = reducer.reduce(state, oldToken);
      }
      const turn = state.turns["id-2"];
      snapshots.push([event.type, turn]);
      assert.equal(event.runId, "id-2");
    }
    assert.deepEqual(
      snapshots.map(([type, turn]) => [type, turn.content, turn.status]),
      [
        ["speaker_changed", "", "running"],
        ["turn_started", "", "running"],
        ["token", "discard", "running"],
        ["turn_failed", "discard", "running"],
        ["provider_fallback", "", "running"],
        ["token", "re", "running"],
        ["token", "replacement", "running"],
        ["turn_completed", "replacement", "completed"],
      ],
    );
    assert.deepEqual(
      snapshots.map(([, turn]) => turn.attemptId),
      legacy
        ? Array(8).fill(undefined)
        : Array(4).fill("id-2").concat(Array(4).fill("id-3")),
    );
    assert.equal(state.activeTurnId, undefined);
  }
});

async function sharedBudget(limitMicros, overrides = {}) {
  const context = { tenantId: tenant.tenantId, actorId: "actor" };
  const service = new SharedBudgetServiceV1(
    new InMemorySharedBudgetStoreV1(),
    { authenticate: async (actor) => actor, authorize: async () => true },
    { clock: () => new Date("2025-01-01"), id: () => "claim" },
  );
  const account = "shared",
    period = "january";
  await service.configure(context, {
    accountId: account,
    id: period,
    operationId: "configure",
    expectedRevision: null,
    currency: "USD",
    startsAt: "2025-01-01T00:00:00.000Z",
    endsAt: "2025-02-01T00:00:00.000Z",
    limitMicros,
    categoryLimits: {},
  });
  return {
    attemptBudget: createSessionSharedBudgetV1({
      service,
      context: () => context,
      accountId: account,
      category: "inference",
      maximumMicros: () => 10,
      price: () => ({
        inputMicrosPerMillion: 1_000_000,
        outputMicrosPerMillion: 1_000_000,
      }),
      ...overrides,
    }),
    async reservations() {
      return (await service.reservations(context, account, period)).items;
    },
    async balance() {
      const { heldMicros, spentMicros } = await service.read(
        context,
        account,
        period,
      );
      return { heldMicros, spentMicros };
    },
    reconcile(operationId, outcome) {
      return service.reconcile(context, account, operationId, {
        proofRefs: ["provider-receipt"],
        outcome,
      });
    },
  };
}

test("a denied initial or fallback reservation prevents the provider call", async () => {
  for (const limit of [9, 19]) {
    const budget = await sharedBudget(limit);
    const calls = [];
    const result = await session(async function* (agent) {
      calls.push([agent.platform, await budget.balance()]);
      yield { type: "token", content: "partial" };
      yield { type: "failed", content: "interrupted" };
    }, budget).run({ input: "Synthetic request." });
    assert.equal(result.stopReason, "cost_budget");
    assert.equal(result.turnsCompleted, 0);
    assert.deepEqual(
      calls,
      limit === 9 ? [] : [["primary", { heldMicros: 10, spentMicros: 0 }]],
    );
    assert.deepEqual(
      (await budget.reservations()).map((item) => item.status),
      limit === 9 ? [] : ["uncertain"],
    );
    assert.deepEqual(await budget.balance(), {
      heldMicros: limit === 9 ? 0 : 10,
      spentMicros: 0,
    });
  }
});

test("fallback settles its own cache-priced usage and retains the other holds for reconciliation", async () => {
  const pricedModels = [];
  const budget = await sharedBudget(30, {
    price(attempt, model) {
      pricedModels.push([attempt.agent.platform, model]);
      return {
        inputMicrosPerMillion: 2_000_000,
        outputMicrosPerMillion: 500_000,
        cachedInputMicrosPerMillion: 100_000,
      };
    },
  });
  const result = await session(async function* (agent) {
    if (agent.platform === "primary") {
      yield { type: "failed", content: "interrupted" };
    } else if (agent.id === "first") {
      assert.deepEqual(await budget.balance(), {
        heldMicros: 20,
        spentMicros: 0,
      });
      yield {
        type: "completed",
        content: "fallback",
        payload: {
          model: "effective-model",
          usage: { inputTokens: 3, cachedInputTokens: 2, outputTokens: 1 },
        },
      };
    } else {
      yield { type: "completed", content: "usage unavailable" };
    }
  }, budget).run({ input: "Synthetic request." });
  assert.equal(result.turnsCompleted, 2);
  assert.deepEqual(pricedModels, [["backup", "effective-model"]]);
  const records = await budget.reservations();
  assert.equal(new Set(records.map((record) => record.operationId)).size, 3);
  assert.deepEqual(
    records.find((record) => record.status === "settled")?.usage,
    { inputTokens: 3, outputTokens: 1, costMicros: 3 },
  );
  const pending = records.filter((record) => record.status === "uncertain");
  assert.equal(pending.length, 2);
  assert.deepEqual(await budget.balance(), { heldMicros: 20, spentMicros: 3 });
  const operationId = async (attemptId) =>
    `session:${await eventRecordDigestV1({ sessionId: result.sessionId, attemptId })}`;
  const failedAttempt = await operationId("id-2");
  const missingUsageAttempt = await operationId("id-4");
  assert.deepEqual(
    new Set(pending.map((record) => record.operationId)),
    new Set([failedAttempt, missingUsageAttempt]),
  );
  const outcome = {
    kind: "spent",
    usage: { inputTokens: 1, outputTokens: 2, costMicros: 4 },
  };
  await budget.reconcile(failedAttempt, outcome);
  await budget.reconcile(failedAttempt, outcome);
  assert.deepEqual(await budget.balance(), { heldMicros: 10, spentMicros: 7 });
  await budget.reconcile(missingUsageAttempt, {
    kind: "spent",
    usage: { inputTokens: 1, outputTokens: 1, costMicros: 2 },
  });
  assert.deepEqual(await budget.balance(), { heldMicros: 0, spentMicros: 9 });
});

test("partially reported usage and early iterator closure leave reservations uncertain", async () => {
  const budget = await sharedBudget(30);
  const run = session(async function* () {
    yield { type: "token", content: "partial" };
    yield { type: "completed", payload: { usage: { inputTokens: 1 } } };
  }, budget);
  assert.equal(
    (await run.run({ input: "Synthetic request." })).turnsCompleted,
    2,
  );
  for await (const event of run.stream({ input: "Close early." })) {
    if (event.type === "token") break;
  }
  assert.deepEqual(
    (await budget.reservations()).map((record) => record.status),
    Array(3).fill("uncertain"),
  );
  assert.deepEqual(await budget.balance(), { heldMicros: 30, spentMicros: 0 });
});

test("concurrent sessions share capacity and complete usage without an effective price remains held", async () => {
  const budget = await sharedBudget(10, { price: () => undefined });
  const entered = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const first = session(async function* () {
    entered.resolve();
    await finish.promise;
    yield {
      type: "completed",
      content: "completed",
      payload: { usage: { inputTokens: 1, outputTokens: 1 } },
    };
  }, budget).run({ sessionId: "first", input: "Synthetic request." });
  let secondCalled = false;
  await Promise.race([
    entered.promise,
    first.then(() => assert.fail("The first provider was never entered.")),
  ]);
  try {
    const second = await session(async function* () {
      secondCalled = true;
      yield { type: "completed" };
    }, budget).run({ sessionId: "second", input: "Synthetic request." });
    assert.equal(second.stopReason, "cost_budget");
    assert.equal(secondCalled, false);
  } finally {
    finish.resolve();
  }
  assert.equal((await first).turnsCompleted, 1);
  assert.deepEqual(
    (await budget.reservations()).map((record) => record.status),
    ["uncertain"],
  );
  assert.deepEqual(await budget.balance(), { heldMicros: 10, spentMicros: 0 });
});
