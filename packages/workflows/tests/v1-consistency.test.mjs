import assert from "node:assert/strict";
import test from "node:test";

import {
  createInitialProcessRunV1,
  createProcessDefinitionV1,
  createProcessSignalV1,
  createTaskDefinitionV1,
  digestWorkflowJsonV1,
  InMemoryProcessRunnerV1,
  InMemoryProcessWorkerV1,
  InMemoryWorkflowStoreV1,
} from "@agentplat/workflows";

const start = {
  tenantId: "tenant-a",
  runId: "run-a",
  processId: "process-a",
  processVersion: "1",
  operationId: "start-a",
  idempotencyKey: "start-a",
  logicalTime: "2026-08-28T12:00:00.000Z",
};
const { tenantId, runId } = start;
const deadline = "2026-08-28T12:00:01.000Z";

function mutation(identity, logicalTime = deadline) {
  return {
    tenantId,
    runId,
    operationId: identity,
    idempotencyKey: identity,
    logicalTime,
  };
}

function wait(stageId, extra = {}) {
  return {
    schemaVersion: 1,
    stageId,
    name: stageId,
    kind: "await_signal",
    signalType: "review.recorded",
    dependsOn: [],
    ...extra,
  };
}

function definition(stages, limits) {
  return createProcessDefinitionV1({
    processId: start.processId,
    version: start.processVersion,
    name: "Review",
    stages,
    ...(limits ? { limits } : {}),
  });
}

function signal(
  signalId,
  signalType = "review.recorded",
  receivedAt = deadline,
) {
  return {
    signalId,
    signalType,
    receivedAt,
    sourceType: "test",
    sourceId: "review",
  };
}

test("start retries resume across initial creation and first-transition commit cuts", async () => {
  for (const cut of [
    "before-create",
    "after-create",
    "before-transition",
    "after-transition",
  ]) {
    class InterruptibleStore extends InMemoryWorkflowStoreV1 {
      cut = cut;
      async createProcessRunWithStart(...args) {
        if (this.cut === "before-create") throw new Error("interrupted");
        const result = await super.createProcessRunWithStart(...args);
        if (this.cut === "after-create") throw new Error("interrupted");
        return result;
      }
      async compareAndSetProcessRun(input) {
        if (this.cut === "before-transition") throw new Error("interrupted");
        const result = await super.compareAndSetProcessRun(input);
        if (this.cut === "after-transition") throw new Error("interrupted");
        return result;
      }
    }
    const store = new InterruptibleStore();
    const original = new InMemoryProcessRunnerV1(store);
    await original.registerProcessDefinition(
      tenantId,
      definition([wait("review")]),
    );
    await assert.rejects(original.start(start), /interrupted/u, cut);
    assert.equal(
      await store.countOperations(tenantId, runId),
      cut === "before-create" ? 0 : 1,
      cut,
    );
    store.cut = undefined;
    const first = new InMemoryProcessRunnerV1(store);
    const second = new InMemoryProcessRunnerV1(store);
    const results = await Promise.all([
      first.start(start),
      second.start(start),
    ]);
    assert.deepEqual(results[0].run, results[1].run, cut);
    assert.equal(results[0].run.revision, 1, cut);
    assert.equal(results[0].run.status, "waiting", cut);
    assert.equal(await store.countOperations(tenantId, runId), 1, cut);
    await assert.rejects(
      second.start({ ...start, input: { changed: true } }),
      /idempotency/u,
    );
    await assert.rejects(
      second.start({ ...start, runId: "other-run" }),
      /idempotency/u,
    );
    assert.equal(
      await second.describe({ tenantId, runId: "other-run" }),
      undefined,
    );
    await assert.rejects(
      second.start({ ...start, idempotencyKey: "different-start" }),
      /already exists/u,
    );
  }
});

test("start rejects a legacy run whose start request was never recorded", async () => {
  const store = new InMemoryWorkflowStoreV1();
  const runner = new InMemoryProcessRunnerV1(store);
  const process = definition([wait("review")]);
  await runner.registerProcessDefinition(tenantId, process);
  await store.createProcessRun(createInitialProcessRunV1(process, start));
  await assert.rejects(runner.start(start), /already exists/u);
});

test("concurrent identical starts retain one task attempt and one invocation", async () => {
  const store = new InMemoryWorkflowStoreV1();
  let invocations = 0;
  const taskExecutor = {
    async execute() {
      invocations++;
      return { status: "completed" };
    },
  };
  const first = new InMemoryProcessRunnerV1(store, {
    workerId: "runner-a",
    taskExecutor,
  });
  const second = new InMemoryProcessRunnerV1(store, {
    workerId: "runner-b",
    taskExecutor,
  });
  await first.registerTaskDefinition(
    tenantId,
    createTaskDefinitionV1({
      taskDefinitionId: "task-a",
      version: "1",
      name: "Task",
      handlerKey: "handler-a",
      handlerDigest: digestWorkflowJsonV1("handler", "task"),
      effectClass: "internal",
    }),
  );
  await first.registerProcessDefinition(
    tenantId,
    definition([
      {
        schemaVersion: 1,
        stageId: "task",
        name: "Task",
        kind: "task",
        dependsOn: [],
        taskDefinitionId: "task-a",
        taskDefinitionVersion: "1",
      },
    ]),
  );
  const [left, right] = await Promise.all([
    first.start(start),
    second.start(start),
  ]);
  assert.deepEqual(left.run, right.run);
  assert.equal(invocations, 1);
  assert.equal(
    (await store.listTaskRuns({ tenantId, processRunId: runId })).length,
    1,
  );
  assert.equal(await store.countOperations(tenantId, runId), 1);
});

test("idle worker polls leave capacity for bounded signal admission and cancellation", async () => {
  for (const limit of [4, 64]) {
    const store = new InMemoryWorkflowStoreV1();
    const runner = new InMemoryProcessRunnerV1(store);
    const worker = new InMemoryProcessWorkerV1(store, runner);
    await runner.registerProcessDefinition(
      tenantId,
      definition([wait("review")], {
        maximumRetainedOperations: limit,
      }),
    );
    const { run } = await runner.start(start);
    for (let i = 0; i < limit + 2; i++) {
      const logicalTime = new Date(
        Date.parse(start.logicalTime) + i,
      ).toISOString();
      assert.deepEqual(await worker.runOnce({ logicalTime }), {
        inspected: 1,
        advancedRunIds: [],
      });
    }
    assert.equal(await store.countOperations(tenantId, runId), 1);
    assert.deepEqual(await runner.describe(start), run);

    const requests = Array.from({ length: limit + 2 }, (_, index) => {
      const identity = `signal-${index}`;
      return { ...mutation(identity), signal: signal(identity, "unrelated") };
    });
    const results = await Promise.allSettled(
      requests.map((input) => new InMemoryProcessRunnerV1(store).signal(input)),
    );
    assert.equal(
      results.filter(({ status }) => status === "fulfilled").length,
      limit - 1,
    );
    for (const result of results)
      if (result.status === "rejected")
        assert.match(result.reason.message, /retained operation limit/u);
    assert.equal(await store.countOperations(tenantId, runId), limit);
    assert.equal((await store.listSignals(tenantId, runId)).length, limit - 1);
    const admitted =
      requests[results.findIndex(({ status }) => status === "fulfilled")];
    assert.equal((await runner.signal(admitted)).disposition, "replayed");
    await assert.rejects(
      runner.signal({ ...admitted, logicalTime: start.logicalTime }),
      /idempotency/u,
    );
    assert.deepEqual(
      (await runner.advance({ ...mutation("poll"), retainNoProgress: false }))
        .run,
      run,
    );
    await assert.rejects(
      runner.advance(mutation("strict-advance")),
      /retained operation limit/u,
    );
    const cancel = { ...mutation("cancel"), reasonCode: "operator_requested" };
    assert.equal((await runner.cancel(cancel)).run.status, "canceled");
    assert.equal((await runner.describe(start)).status, "canceled");
    assert.equal((await runner.cancel(cancel)).disposition, "replayed");
    await assert.rejects(
      runner.cancel({ ...cancel, reasonCode: "changed" }),
      /idempotency/u,
    );
    await assert.rejects(
      runner.cancel({ ...cancel, idempotencyKey: "extra-cancel" }),
      /retained operation limit/u,
    );
    assert.equal(await store.countOperations(tenantId, runId), limit + 1);
  }
});

test("signal admission preserves the signal ceiling and exact duplicate identity", async () => {
  const store = new InMemoryWorkflowStoreV1();
  const first = new InMemoryProcessRunnerV1(store);
  const second = new InMemoryProcessRunnerV1(store);
  await first.registerProcessDefinition(
    tenantId,
    definition([wait("review")], { maximumRetainedSignals: 1 }),
  );
  await first.start(start);
  const requests = ["first", "second"].map((id) => ({
    ...mutation(id),
    signal: signal(id, "unrelated"),
  }));
  const results = await Promise.allSettled([
    first.signal(requests[0]),
    second.signal(requests[1]),
  ]);
  const accepted =
    requests[results.findIndex(({ status }) => status === "fulfilled")];
  assert.match(
    results.find(({ status }) => status === "rejected").reason.message,
    /retained signal limit/u,
  );
  assert.equal((await store.listSignals(tenantId, runId)).length, 1);
  assert.equal(await store.countOperations(tenantId, runId), 2);
  const duplicate = { ...accepted, ...mutation("duplicate") };
  await first.signal(duplicate);
  await assert.rejects(
    first.signal({
      ...duplicate,
      ...mutation("changed"),
      signal: { ...accepted.signal, payload: { changed: true } },
    }),
    /signal identity/u,
  );
  assert.equal(await store.countOperations(tenantId, runId), 3);
});

test("every advance reads signals once and consumes them in store order across wait stages", async () => {
  for (const waits of [1, 32, 128]) {
    for (const retained of [0, 64, 1_024]) {
      const store = new InMemoryWorkflowStoreV1();
      const readSignals = store.listSignals.bind(store);
      let reads = 0;
      store.listSignals = async (...args) => {
        reads++;
        return readSignals(...args);
      };
      const runner = new InMemoryProcessRunnerV1(store);
      await runner.registerProcessDefinition(
        tenantId,
        definition(
          Array.from({ length: waits }, (_, i) =>
            wait(`review-${i}`, { correlationKey: "selected" }),
          ),
        ),
      );
      await runner.start(start);
      assert.equal(reads, 1, "initial advance");
      for (let i = retained - 1; i >= 0; i--) {
        const candidate = signal(`signal-${String(i).padStart(4, "0")}`);
        await store.appendSignal(
          createProcessSignalV1({
            ...candidate,
            tenantId,
            runId,
            correlationKey: i < waits ? "selected" : "unrelated",
          }),
        );
      }
      reads = 0;
      const { run } = await runner.advance(mutation("advance"));
      assert.equal(reads, 1, "subsequent advance");
      assert.deepEqual(
        run.stageStates.flatMap((state) => state.consumedSignalId ?? []),
        Array.from(
          { length: Math.min(waits, retained) },
          (_, i) => `signal-${String(i).padStart(4, "0")}`,
        ),
      );
    }
  }
});

test("a concurrent append invalidates a draft timeout and wakes the waiting stage", async () => {
  const store = new InMemoryWorkflowStoreV1();
  const runner = new InMemoryProcessRunnerV1(store);
  await runner.registerProcessDefinition(
    tenantId,
    definition([wait("review", { timeoutMs: 1_000 })]),
  );
  await runner.start(start);
  const commit = store.compareAndSetProcessRun.bind(store);
  let appends = 0;
  store.compareAndSetProcessRun = async (input) => {
    if (input.expectedSignalCount === 0) {
      assert.equal(input.run.stageStates[0].outcome, "timed_out");
      appends++;
      await store.appendSignal(
        createProcessSignalV1({ tenantId, runId, ...signal("concurrent") }),
      );
    }
    return commit(input);
  };
  const { run } = await runner.advance(mutation("advance"));
  assert.equal(appends, 1);
  assert.equal(run.revision, 2);
  assert.equal(run.stageStates[0].consumedSignalId, "concurrent");
  assert.equal(run.stageStates[0].outcome, "signal_received");
});

test("an idle advance checks for an append that arrived after its only signal read", async () => {
  const store = new InMemoryWorkflowStoreV1();
  const runner = new InMemoryProcessRunnerV1(store);
  await runner.registerProcessDefinition(
    tenantId,
    definition([wait("review")]),
  );
  await runner.start(start);
  const list = store.listSignals.bind(store);
  let reads = 0;
  store.listSignals = async (...args) => {
    const snapshot = await list(...args);
    if (++reads === 1)
      await store.appendSignal(
        createProcessSignalV1({ tenantId, runId, ...signal("late") }),
      );
    return snapshot;
  };
  const { run } = await runner.advance({
    ...mutation("poll"),
    retainNoProgress: false,
  });
  assert.equal(reads, 2);
  assert.equal(run.stageStates[0].consumedSignalId, "late");
});

test("an admitted signal resumes after a cut and keeps its immutable request", async () => {
  const store = new InMemoryWorkflowStoreV1();
  const runner = new InMemoryProcessRunnerV1(store);
  await runner.registerProcessDefinition(
    tenantId,
    definition([wait("first"), wait("second")]),
  );
  await runner.start(start);
  const reserve = store.reserveOperation.bind(store);
  let interrupt = true;
  store.reserveOperation = async (...args) => {
    const admitted = await reserve(...args);
    if (interrupt) {
      interrupt = false;
      throw new Error("response lost after admission");
    }
    return admitted;
  };
  const request = { ...mutation("first"), signal: signal("first") };
  await assert.rejects(runner.signal(request), /response lost/u);
  const reopened = new InMemoryProcessRunnerV1(store);
  await assert.rejects(
    reopened.signal({ ...request, signal: signal("changed") }),
    /idempotency/u,
  );
  const newer = "2026-08-28T12:00:02.000Z";
  const result = await reopened.signal({
    ...mutation("second", newer),
    signal: signal("second"),
  });
  assert.equal(result.run.status, "completed");
  assert.deepEqual((await reopened.signal(request)).run, result.run);
  assert.equal((await reopened.signal(request)).disposition, "replayed");
  assert.equal(await store.countOperations(tenantId, runId), 3);
  assert.equal(await store.countSignals(tenantId, runId), 2);
});

test("a polling draft that loses the revision race leaves no operation receipt", async () => {
  const store = new InMemoryWorkflowStoreV1();
  const runner = new InMemoryProcessRunnerV1(store);
  const other = new InMemoryProcessRunnerV1(store);
  await runner.registerProcessDefinition(
    tenantId,
    definition([wait("review", { timeoutMs: 1_000 })]),
  );
  await runner.start(start);
  const commit = store.compareAndSetProcessRun.bind(store);
  store.compareAndSetProcessRun = async (input) => {
    if (input.operation?.idempotencyKey === "loser")
      await other.advance({ ...mutation("winner"), retainNoProgress: false });
    return commit(input);
  };
  await assert.rejects(
    runner.advance({ ...mutation("loser"), retainNoProgress: false }),
    /changed concurrently/u,
  );
  assert.equal(
    await store.getOperation(tenantId, "advance", "loser"),
    undefined,
  );
  assert.equal(await store.countOperations(tenantId, runId), 2);
});

test("a matching signal durably cancels a run with no compensation stages", async () => {
  const store = new InMemoryWorkflowStoreV1();
  const runner = new InMemoryProcessRunnerV1(store);
  await runner.registerProcessDefinition(
    tenantId,
    createProcessDefinitionV1({
      processId: start.processId,
      version: start.processVersion,
      name: "Review",
      stages: [wait("review")],
      cancellationTriggers: [
        {
          kind: "signal",
          signalType: "review.canceled",
          reasonCode: "source_canceled",
        },
      ],
    }),
  );
  await runner.start(start);
  const request = {
    ...mutation("trigger"),
    signal: signal("cancellation", "review.canceled"),
  };
  const result = await runner.signal(request);
  assert.equal(result.run.status, "canceled");
  assert.deepEqual(await runner.describe(start), result.run);
  assert.equal((await runner.signal(request)).disposition, "replayed");
});
