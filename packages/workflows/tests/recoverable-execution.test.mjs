import assert from "node:assert/strict";
import test from "node:test";
import { runRecoverableExecution } from "../dist/index.js";

const identity = { operationId: "operation-1", inputDigest: "input-1" };
const measured = {
  reply: "Ready.",
  usage: { inputTokens: 12, outputTokens: 4 },
};

function fixture() {
  const reservations = new Set();
  const records = new Map();
  const settlements = new Map();
  const events = [];
  let invoked = 0;
  const ports = {
    async read({ operationId }) {
      return records.get(operationId);
    },
    async reserve({ operationId }) {
      if (reservations.has(operationId)) return "existing";
      reservations.add(operationId);
      return "acquired";
    },
    async write({ operationId }, record) {
      assert.equal(records.has(operationId), false);
      events.push("write");
      records.set(operationId, structuredClone(record));
    },
    async settle({ operationId }, value) {
      assert.deepEqual(records.get(operationId).value, value);
      events.push("settle");
      if (!settlements.has(operationId))
        settlements.set(operationId, { id: "settlement-1" });
      return settlements.get(operationId);
    },
  };
  const prepare = () => async () => {
    invoked++;
    events.push("invoke");
    return measured;
  };
  return {
    ports,
    prepare,
    records,
    reservations,
    settlements,
    events,
    invoked: () => invoked,
  };
}

test("persists measured output before settlement and recovers it for a delivery retry", async () => {
  const f = fixture();
  const result = await runRecoverableExecution(identity, f.ports, f.prepare);
  assert.deepEqual(result, {
    status: "completed",
    value: measured,
    receipt: { id: "settlement-1" },
  });
  const retry = await runRecoverableExecution(identity, { ...f.ports }, () =>
    assert.fail("already prepared"),
  );
  assert.deepEqual(retry, result);
  assert.deepEqual(f.events, ["invoke", "write", "settle", "settle"]);
  assert.equal(f.settlements.size, 1);

  const conflict = await runRecoverableExecution(
    { ...identity, inputDigest: "different-input" },
    f.ports,
    f.prepare,
  );
  assert.deepEqual(conflict, { status: "conflict" });
  assert.equal(f.invoked(), 1);
  assert.equal(f.events.filter((event) => event === "settle").length, 2);
});

test("retries settlement without another invocation after a lost acknowledgement", async () => {
  const f = fixture();
  await assert.rejects(
    runRecoverableExecution(
      identity,
      {
        ...f.ports,
        async settle(...args) {
          await f.ports.settle(...args);
          throw new Error("acknowledgement lost");
        },
      },
      f.prepare,
    ),
    /acknowledgement lost/,
  );
  const retry = await runRecoverableExecution(identity, f.ports, f.prepare);
  assert.deepEqual(retry.value, measured);
  assert.equal(f.settlements.size, 1);
  assert.equal(f.invoked(), 1);
});

test("recovers a committed result after the result write acknowledgement is lost", async () => {
  const f = fixture();
  await assert.rejects(
    runRecoverableExecution(
      identity,
      {
        ...f.ports,
        async write(...args) {
          await f.ports.write(...args);
          throw new Error("write acknowledgement lost");
        },
      },
      f.prepare,
    ),
    /write acknowledgement lost/,
  );
  assert.equal(f.settlements.size, 0);
  assert.equal(
    (await runRecoverableExecution(identity, f.ports, f.prepare)).status,
    "completed",
  );
  assert.equal(f.settlements.size, 1);
  assert.equal(f.invoked(), 1);
});

test("only the reservation winner invokes under concurrency", async () => {
  const f = fixture();
  let start, finish;
  const started = new Promise((resolve) => {
    start = resolve;
  });
  const released = new Promise((resolve) => {
    finish = resolve;
  });
  const first = runRecoverableExecution(identity, f.ports, () => async () => {
    start();
    await released;
    return f.prepare()();
  });
  await started;
  try {
    assert.deepEqual(
      await runRecoverableExecution(identity, f.ports, f.prepare),
      { status: "pending" },
    );
  } finally {
    finish();
  }
  const result = await first;
  assert.deepEqual(
    await runRecoverableExecution(identity, f.ports, f.prepare),
    result,
  );
  assert.equal(f.invoked(), 1);
});

test("losing the reservation observes a result committed after the first lookup", async () => {
  const f = fixture();
  const winner = await runRecoverableExecution(identity, f.ports, f.prepare);
  let initial = true;
  const retry = await runRecoverableExecution(
    identity,
    {
      ...f.ports,
      async read(key) {
        if (initial) {
          initial = false;
          return undefined;
        }
        return f.ports.read(key);
      },
    },
    f.prepare,
  );
  assert.deepEqual(retry, winner);
  assert.equal(f.invoked(), 1);
});

test("never repeats an ambiguous invocation or settles without a confirmed result", async () => {
  const f = fixture();
  let calls = 0;
  const result = await runRecoverableExecution(
    identity,
    f.ports,
    () => async () => {
      calls++;
      throw new Error("provider response lost");
    },
  );
  assert.deepEqual(result, { status: "unconfirmed" });
  assert.deepEqual(
    await runRecoverableExecution(identity, f.ports, f.prepare),
    result,
  );
  assert.equal(calls, 1);
  assert.equal(f.invoked(), 0);
  assert.equal(f.settlements.size, 0);
});

test("an interrupted write without a committed result leaves the reservation pending", async () => {
  const f = fixture();
  await assert.rejects(
    runRecoverableExecution(
      identity,
      {
        ...f.ports,
        async write() {
          throw new Error("storage unavailable");
        },
      },
      f.prepare,
    ),
    /storage unavailable/,
  );
  assert.deepEqual(
    await runRecoverableExecution(identity, f.ports, f.prepare),
    { status: "pending" },
  );
  assert.equal(f.settlements.size, 0);
  assert.equal(f.invoked(), 1);
});

test("preparation validates before reserving, and denial leaves the operation retryable", async () => {
  const f = fixture();
  await assert.rejects(
    runRecoverableExecution(identity, f.ports, () => {
      throw new Error("invalid input");
    }),
    /invalid input/,
  );
  assert.equal(f.reservations.size, 0);
  const denied = await runRecoverableExecution(
    identity,
    {
      ...f.ports,
      async reserve() {
        return "denied";
      },
    },
    f.prepare,
  );
  assert.deepEqual(denied, { status: "denied" });
  assert.equal(f.invoked(), 0);
  assert.equal(
    (await runRecoverableExecution(identity, f.ports, f.prepare)).status,
    "completed",
  );
});
