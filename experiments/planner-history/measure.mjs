import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { Client } from "pg";
import {
  createAgentRoomPlanner,
  InMemoryRoomPlannerStore,
  roomPlannerBudget,
} from "@agentplat/rooms";

const checkpointInterval = 32;
const cycles = 250;
const scope = { tenantId: "sample", roomId: "history" };
const listKeys = ["events", "operations", "decisions", "notifications"];

function delta(previous, current) {
  const fields = Object.fromEntries(
    Object.entries(current).filter(
      ([key, value]) =>
        !listKeys.includes(key) && !isDeepStrictEqual(previous[key], value),
    ),
  );
  const removed = Object.keys(previous).filter(
    (key) => !Object.hasOwn(current, key),
  );
  const lists = Object.fromEntries(
    listKeys.map((key) => [
      key,
      {
        length: current[key].length,
        entries: current[key].flatMap((entry, index) =>
          isDeepStrictEqual(previous[key][index], entry)
            ? []
            : [[index, entry]],
        ),
      },
    ]),
  );
  return { fields, removed, lists };
}

function apply(previous, { fields, removed, lists }) {
  const current = { ...previous, ...fields };
  for (const key of removed) delete current[key];
  for (const [key, { length, entries }] of Object.entries(lists)) {
    const list = previous[key].slice(0, length);
    for (const [index, entry] of entries) list[index] = entry;
    current[key] = list;
  }
  return current;
}

async function* revisions() {
  const store = new InMemoryRoomPlannerStore();
  const planner = createAgentRoomPlanner({
    store,
    reservationMicros: { reason: 10, task: 10, review: 10, direct: 10 },
    clock: () => new Date("2026-10-15T00:00:00Z"),
    authorize: async () => {},
    resolveEvent: async (_, id) => ({
      id,
      kind: "message",
      actorId: "human",
      content: `Synthetic request ${id}`,
    }),
    route: async () => [],
    context: async () => ({}),
    reasoner: {
      propose: async ({ event }) => ({
        proposal: { kind: "respond", content: `Response for ${event.id}` },
        usage: { costMicros: 2, inputTokens: 5, outputTokens: 5 },
      }),
    },
    execute: async () => assert.fail("No tasks in this workload"),
    verify: async () => assert.fail("No reviews in this workload"),
    deliver: async () => {},
  });
  const save = store.compareAndSet.bind(store);
  const saved = [];
  store.compareAndSet = async (expected, state) => {
    const committed = await save(expected, state);
    assert.ok(committed);
    saved.push(JSON.parse(JSON.stringify(state)));
    return committed;
  };
  await planner.configure(scope, {
    mode: "execute",
    budgetLimitMicros: 10_000,
  });
  yield saved.shift();
  for (let index = 1; index <= cycles; index++) {
    await planner.acceptEvent(scope, `request-${index}`);
    await planner.runOnce(scope);
    await planner.runOnce(scope);
    yield* saved.splice(0);
  }
}

async function measure(client) {
  await client.query(`
    CREATE TEMP TABLE snapshots (revision bigint PRIMARY KEY, state jsonb NOT NULL);
    CREATE TEMP TABLE checkpoints (revision bigint PRIMARY KEY, state jsonb NOT NULL);
  `);
  const samples = [];
  let previous;
  for await (const current of revisions()) {
    const { revision } = current;
    const checkpoint = revision - (revision % checkpointInterval);
    let started = performance.now();
    const full = JSON.stringify(current);
    await client.query("INSERT INTO snapshots VALUES ($1, $2)", [
      revision,
      full,
    ]);
    const fullWrite = performance.now() - started;
    started = performance.now();
    const compact = JSON.stringify(
      revision === checkpoint ? current : delta(previous, current),
    );
    await client.query("INSERT INTO checkpoints VALUES ($1, $2)", [
      revision,
      compact,
    ]);
    const compactWrite = performance.now() - started;
    started = performance.now();
    const baseline = (
      await client.query("SELECT state FROM snapshots WHERE revision = $1", [
        revision,
      ])
    ).rows[0].state;
    const fullRead = performance.now() - started;
    started = performance.now();
    const { rows } = await client.query(
      "SELECT revision, state FROM checkpoints WHERE revision BETWEEN $1 AND $2 ORDER BY revision",
      [checkpoint, revision],
    );
    assert.equal(rows.length, revision - checkpoint + 1);
    const restored = rows
      .slice(1)
      .reduce((state, row) => apply(state, row.state), rows[0].state);
    const compactRead = performance.now() - started;
    assert.deepEqual(restored, baseline, `State at revision ${revision}`);
    assert.deepEqual(roomPlannerBudget(restored), roomPlannerBudget(current));
    assert.deepEqual(restored.decisions, current.decisions);
    samples.push({
      revision,
      fullBytes: Buffer.byteLength(full),
      compactBytes: Buffer.byteLength(compact),
      fullWrite,
      compactWrite,
      fullRead,
      compactRead,
    });
    previous = current;
  }
  const total = (key) => samples.reduce((sum, sample) => sum + sample[key], 0);
  const p50 = (key, from, through) => {
    const ordered = samples
      .slice(from, through + 1)
      .map((sample) => sample[key])
      .sort((a, b) => a - b);
    return +ordered[Math.floor(ordered.length / 2)].toFixed(3);
  };
  const buckets = [
    [0, 99],
    [450, 549],
    [901, 1000],
  ];
  const {
    rows: [allocated],
  } = await client.query(`
    SELECT pg_total_relation_size('snapshots') AS full,
           pg_total_relation_size('checkpoints') AS compact
  `);
  return {
    interval: checkpointInterval,
    equivalentRevisions: samples.length,
    logicalBytes: { full: total("fullBytes"), compact: total("compactBytes") },
    allocatedBytes: allocated,
    rowsWrittenPerRevisionPerVariant: 1,
    samples: [0, 100, 500, 1000].map((i) => samples[i]),
    timingMsMedian: buckets.map(([from, through]) => ({
      from,
      through,
      fullWrite: p50("fullWrite", from, through),
      compactWrite: p50("compactWrite", from, through),
      fullRead: p50("fullRead", from, through),
      compactRead: p50("compactRead", from, through),
    })),
  };
}

const [host, port] = process.argv.slice(2);
assert.ok(
  host?.startsWith("/") && /^\d+$/.test(port),
  "Pass a disposable PostgreSQL socket directory and port",
);
const client = new Client({ host, port: Number(port), database: "postgres" });
await client.connect();
try {
  console.log(JSON.stringify(await measure(client), null, 2));
} finally {
  await client.end();
}
