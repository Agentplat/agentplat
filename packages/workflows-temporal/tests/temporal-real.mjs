import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { ApplicationFailure, Client, Connection } from "@temporalio/client";
import { NativeConnection, Worker } from "@temporalio/worker";
import {
  InMemoryProcessRunnerV1,
  InMemoryWorkflowStoreV1,
  createProcessDefinitionV1,
  createTaskDefinitionV1,
  digestWorkflowJsonV1,
} from "@agentplat/workflows";

import {
  TemporalProcessRunnerV1,
  TemporalWorkflowNotifierV1,
  createTemporalWorkflowActivitiesV1,
} from "../dist/index.js";

import {
  governedProcessWorkflowV1,
  notifyWorkflowProcessV1,
} from "../dist/workflow.js";

const address = process.env.TEMPORAL_ADDRESS ?? "127.0.0.1:7233";
const taskQueue = `agentplat-workflows-real-${process.pid}`;
const workflowId = `agentplat-workflows-real-${Date.now()}`;
const workflowsPath = fileURLToPath(
  new URL("../dist/workflow.js", import.meta.url),
);
const tenantId = "tenant:temporal-real";
const runId = "run:temporal-real";
const store = new InMemoryWorkflowStoreV1();
const base = new InMemoryProcessRunnerV1(store);
const initialTime = new Date().toISOString();
await base.registerProcessDefinition(
  tenantId,
  createProcessDefinitionV1({
    processId: "process:temporal-real",
    version: "1",
    name: "Temporal real process",
    stages: [
      {
        schemaVersion: 1,
        stageId: "timer",
        name: "Timer",
        kind: "wait",
        durationMs: 2_000,
        dependsOn: [],
      },
      {
        schemaVersion: 1,
        stageId: "signal",
        name: "Signal",
        kind: "await_signal",
        signalType: "fact.available",
        dependsOn: [{ stageId: "timer", outcomes: ["succeeded"] }],
      },
    ],
  }),
);

const native = await NativeConnection.connect({ address });
const clientConnection = await Connection.connect({ address });
const client = new Client({ connection: clientConnection });
const notifier = new TemporalWorkflowNotifierV1({
  client,
  taskQueue,
  rolloverAfterCycles: 1,
  workflowId: () => workflowId,
});
const runner = new TemporalProcessRunnerV1(base, notifier);
let activityCalls = 0;
const delegated = createTemporalWorkflowActivitiesV1({ runner: base });
const activities = {
  async advanceProcess(input) {
    activityCalls += 1;
    return delegated.advanceProcess(input);
  },
};

try {
  const worker1 = await Worker.create({
    connection: native,
    taskQueue,
    workflowsPath,
    activities,
  });
  await worker1.runUntil(async () => {
    await runner.start({
      tenantId,
      runId,
      processId: "process:temporal-real",
      processVersion: "1",
      operationId: "operation:start",
      idempotencyKey: "start",
      logicalTime: initialTime,
    });
    await waitFor(async () => {
      const run = await store.getProcessRun(tenantId, runId);
      return (
        run?.status === "waiting" &&
        run.stageStates[0]?.outcome === "succeeded" &&
        run.stageStates[1]?.status === "waiting"
      );
    });
  });

  const worker2 = await Worker.create({
    connection: native,
    taskQueue,
    workflowsPath,
    activities,
  });
  await worker2.runUntil(async () => {
    const logicalTime = new Date().toISOString();
    const signaled = await runner.signal({
      tenantId,
      runId,
      operationId: "operation:signal",
      idempotencyKey: "signal",
      logicalTime,
      signal: {
        signalId: "signal:fact",
        signalType: "fact.available",
        sourceType: "test",
        sourceId: "source:temporal-real",
        receivedAt: logicalTime,
      },
    });
    assert.equal(signaled.run.status, "completed");
    await client.workflow.getHandle(workflowId).result();
  });

  const boundedWork = await verifyContinuousWork();
  const retries = await verifyRetryProfiles();
  const final = await store.getProcessRun(tenantId, runId);
  assert.equal(final.status, "completed");
  assert.equal(final.stageStates[1].outcome, "signal_received");
  assert.equal(activityCalls >= 2, true);
  console.log(
    JSON.stringify({
      status: "passed",
      activityCalls,
      workerRestarted: true,
      continueAsNewThreshold: 1,
      canonicalRevision: final.revision,
      boundedWork,
      retries,
    }),
  );
} finally {
  await clientConnection.close();
  await native.close();
}

async function waitFor(predicate) {
  const deadline = Date.now() + 20_000;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error("Temporal scenario timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function verifyContinuousWork() {
  const task = createTaskDefinitionV1({
    taskDefinitionId: "task:continuous",
    version: "1",
    name: "Continuous task",
    handlerKey: "handler:continuous",
    handlerDigest: digestWorkflowJsonV1("test-handler", "continuous"),
    effectClass: "internal",
  });
  const stages = Array.from({ length: 9 }, (_, index) => ({
    schemaVersion: 1,
    stageId: `task-${index}`,
    name: `Task ${index}`,
    kind: "task",
    taskDefinitionId: task.taskDefinitionId,
    taskDefinitionVersion: task.version,
    dependsOn: index
      ? [{ stageId: `task-${index - 1}`, outcomes: ["succeeded"] }]
      : [],
  }));
  const runIds = ["run:continuous-a", "run:continuous-b"];
  const traces = new Map(
    runIds.map((runId) => [runId, { stages: [], cycles: [] }]),
  );
  const processRunner = new InMemoryProcessRunnerV1(store, {
    taskExecutor: {
      async execute({ runId, stage }) {
        traces.get(runId).stages.push(stage.stageId);
        return { status: "completed", result: { completed: true } };
      },
    },
  });
  const processId = "process:continuous";
  await store.registerTaskDefinition(tenantId, task);
  await processRunner.registerProcessDefinition(
    tenantId,
    createProcessDefinitionV1({
      processId,
      version: "1",
      name: "Continuous process",
      stages,
      limits: { maximumTransitionsPerAdvance: 1 },
    }),
  );
  const logicalTime = new Date().toISOString();
  const processes = await Promise.all(
    runIds.map(async (runId) => {
      const { run } = await processRunner.start({
        tenantId,
        runId,
        processId,
        processVersion: "1",
        operationId: `start:${runId}`,
        idempotencyKey: `start:${runId}`,
        logicalTime,
      });
      assert.equal(run.status, "running");
      return run;
    }),
  );
  assert.equal(processes[0].revision, processes[1].revision);

  const advance = createTemporalWorkflowActivitiesV1({
    runner: {
      describe: (input) => processRunner.describe(input),
      async advance(input) {
        const result = await processRunner.advance(input);
        const trace = traces.get(input.runId);
        if (trace.cycles.length === 0) {
          assert.equal(result.disposition, trace.lost ? "replayed" : "applied");
        }
        return result;
      },
    },
  }).advanceProcess;
  const worker = await Worker.create({
    connection: native,
    taskQueue,
    workflowsPath,
    activities: {
      async advanceProcess(input) {
        const trace = traces.get(input.runId);
        const result = await advance(input);
        if (trace.cycles.length === 0) {
          const receipt = await store.getOperation(
            input.tenantId,
            "advance",
            input.operationId,
          );
          assert.equal(receipt.runId, input.runId);
          if (!trace.lost) {
            assert.equal(result.terminal, false);
            trace.lost = { input, result, receipt };
            throw ApplicationFailure.retryable(
              "Synthetic lost activity response",
              "ResponseLost",
            );
          }
          assert.deepEqual({ input, result, receipt }, trace.lost);
        }
        trace.cycles.push({ input, result });
        return result;
      },
    },
  });
  const threshold = 2;
  return worker.runUntil(async () => {
    const handles = await Promise.all(
      processes.map((process) =>
        client.workflow.start(governedProcessWorkflowV1, {
          taskQueue,
          workflowId: `${workflowId}-${process.runId}`,
          workflowExecutionTimeout: "20s",
          args: [
            {
              tenantId,
              runId: process.runId,
              expectedRevision: process.revision,
              rolloverAfterCycles: threshold,
            },
          ],
        }),
      ),
    );
    await Promise.all(handles.map((handle) => handle.result()));

    const operationIds = new Set();
    const histories = [];
    const completed = [];
    for (const [index, process] of processes.entries()) {
      const handle = handles[index];
      const {
        cycles,
        stages: executedStages,
        lost,
      } = traces.get(process.runId);
      assert.deepEqual(
        executedStages,
        stages.map((stage) => stage.stageId),
      );
      assert.equal(cycles.at(-1).result.terminal, true);
      assert.equal(
        await store.countOperations(tenantId, process.runId),
        cycles.length + 1,
      );
      for (const [cycle, { input, result }] of cycles.entries()) {
        const expected =
          cycle === 0 ? process.revision : cycles[cycle - 1].result.revision;
        assert.equal(input.expectedRevision, expected);
        assert.equal(result.revision, expected + 1);
        assert.equal(
          input.operationId,
          `temporal-cycle:${handle.firstExecutionRunId}:${cycle}:${expected}`,
        );
        assert.ok(!operationIds.has(input.operationId));
        operationIds.add(input.operationId);
      }
      await assert.rejects(
        processRunner.advance({
          tenantId,
          runId: process.runId,
          operationId: lost.input.operationId,
          idempotencyKey: lost.input.operationId,
          logicalTime: new Date(
            Date.parse(lost.input.logicalTime) + 1,
          ).toISOString(),
        }),
        /workflow idempotency identity conflicts with retained request/u,
      );

      const executionIds = new Set();
      let executionRunId = handle.firstExecutionRunId;
      while (executionRunId) {
        assert.ok(!executionIds.has(executionRunId));
        executionIds.add(executionRunId);
        const history = await client.workflow
          .getHandle(handle.workflowId, executionRunId)
          .fetchHistory();
        histories.push({ history, workflowId: handle.workflowId });
        if (executionIds.size === 1) {
          const firstActivity = history.events.find(
            (event) => event.activityTaskStartedEventAttributes,
          );
          assert.equal(
            firstActivity.activityTaskStartedEventAttributes.attempt,
            2,
          );
        }
        const continued =
          history.events.at(-1).workflowExecutionContinuedAsNewEventAttributes;
        assert.ok(
          !history.events.some((event) => event.timerStartedEventAttributes),
        );
        const scheduled = history.events.filter(
          (event) => event.activityTaskScheduledEventAttributes,
        ).length;
        if (continued) assert.equal(scheduled, threshold);
        else assert.ok(scheduled > 0 && scheduled <= threshold);
        executionRunId = continued?.newExecutionRunId;
      }
      assert.ok(executionIds.size >= 4);
      completed.push({
        executions: executionIds.size,
        cycles: cycles.length,
        tasks: executedStages.length,
      });
    }
    let replayed = 0;
    for await (const replay of Worker.runReplayHistories(
      { workflowsPath },
      histories,
    )) {
      assert.ifError(replay.error);
      replayed += 1;
    }
    assert.equal(replayed, histories.length);
    return { completed, replayed };
  });
}

async function verifyRetryProfiles() {
  const attempts = new Map();
  const signaledRunId = "run:pending-signal";
  const signaledWorkflowId = `${workflowId}-pending-signal`;
  const worker = await Worker.create({
    connection: native,
    taskQueue,
    workflowsPath,
    activities: {
      async advanceProcess(input) {
        if (input.runId === signaledRunId) {
          if (input.expectedRevision === 0) {
            await client.workflow
              .getHandle(signaledWorkflowId)
              .signal(notifyWorkflowProcessV1, 5);
            return {
              revision: 1,
              status: "running",
              terminal: false,
              hasReady: true,
              nextWakeupAt: null,
            };
          }
          assert.equal(input.expectedRevision, 5);
          return {
            revision: 6,
            status: "completed",
            terminal: true,
            hasReady: false,
            nextWakeupAt: null,
          };
        }
        const count = (attempts.get(input.runId) ?? 0) + 1;
        attempts.set(input.runId, count);
        if (count === 1)
          throw ApplicationFailure.retryable(
            "Synthetic transient failure",
            "Transient",
          );
        return {
          revision: 1,
          status: "completed",
          terminal: true,
          hasReady: false,
          nextWakeupAt: null,
        };
      },
    },
  });

  return worker.runUntil(async () => {
    const baseProfile = {
      schemaVersion: 1,
      startToCloseTimeoutMs: 4_000,
      scheduleToCloseTimeoutMs: 10_000,
      maximumAttempts: 3,
      initialIntervalMs: 20,
      maximumIntervalMs: 100,
      backoffCoefficient: 1.5,
    };
    const signaled = await client.workflow.start(governedProcessWorkflowV1, {
      taskQueue,
      workflowId: signaledWorkflowId,
      workflowExecutionTimeout: "20s",
      args: [
        {
          tenantId,
          runId: signaledRunId,
          expectedRevision: 0,
          rolloverAfterCycles: 1,
          activityRetryProfile: baseProfile,
        },
      ],
    });
    await signaled.result();
    const firstHistory = await client.workflow
      .getHandle(signaledWorkflowId, signaled.firstExecutionRunId)
      .fetchHistory();
    const continued =
      firstHistory.events.at(-1).workflowExecutionContinuedAsNewEventAttributes;
    assert.ok(continued?.newExecutionRunId);
    const nextHistory = await client.workflow
      .getHandle(signaledWorkflowId, continued.newExecutionRunId)
      .fetchHistory();
    const scheduled = nextHistory.events.find(
      (event) => event.activityTaskScheduledEventAttributes,
    ).activityTaskScheduledEventAttributes;
    assert.equal(
      Number(scheduled.startToCloseTimeout.seconds) * 1_000,
      baseProfile.startToCloseTimeoutMs,
    );
    assert.equal(
      scheduled.retryPolicy.maximumAttempts,
      baseProfile.maximumAttempts,
    );
    for (const [runId, profile, expectedAttempts] of [
      ["retry-transient", baseProfile, 2],
      [
        "stop-on-transient",
        {
          ...baseProfile,
          startToCloseTimeoutMs: 2_000,
          nonRetryableErrorTypes: ["Transient"],
        },
        1,
      ],
    ]) {
      const handle = await client.workflow.start(governedProcessWorkflowV1, {
        taskQueue,
        workflowId: `${workflowId}-${runId}`,
        workflowExecutionTimeout: "20s",
        args: [
          {
            tenantId,
            runId,
            expectedRevision: 0,
            activityRetryProfile: profile,
          },
        ],
      });
      if (expectedAttempts === 2) await handle.result();
      else
        await assert.rejects(
          handle.result(),
          (error) => error.cause?.cause?.type === "Transient",
        );
      assert.equal(attempts.get(runId), expectedAttempts);

      const { events } = await handle.fetchHistory();
      const scheduled = events.find(
        (event) => event.activityTaskScheduledEventAttributes,
      ).activityTaskScheduledEventAttributes;
      assert.equal(
        Number(scheduled.startToCloseTimeout.seconds) * 1_000,
        profile.startToCloseTimeoutMs,
      );
      assert.equal(
        scheduled.retryPolicy.maximumAttempts,
        profile.maximumAttempts,
      );
      assert.deepEqual(
        scheduled.retryPolicy.nonRetryableErrorTypes ?? [],
        profile.nonRetryableErrorTypes ?? [],
      );
      await Worker.runReplayHistory(
        { workflowsPath },
        { events },
        handle.workflowId,
      );
    }
    return Object.fromEntries(attempts);
  });
}
