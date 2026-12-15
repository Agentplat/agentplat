import assert from "node:assert/strict";
import pg from "pg";
import {
  approveInput,
  decision,
  deliver,
  engines,
  expected,
  initial,
  scenarios,
} from "./contract.mjs";

const [engine, scenario, id, phase] = process.argv.slice(2);
assert.ok(engines.includes(engine));
assert.ok(phase === "setup" || scenarios.includes(scenario));
assert.match(process.env.PGHOST ?? "", /^\/tmp\/review-pg-[A-Za-z0-9]+$/);
assert.match(id, /^[a-z0-9-]+$/);
assert.ok(["setup", "first", "restart"].includes(phase));
const pool = new pg.Pool({
  database: "bench_" + engine,
  max: 6,
  statement_timeout: 15000,
});
const enginesByName = {
  agentplat: () => import("./agentplat.mjs"),
  langgraph: () => import("./langgraph.mjs"),
  mastra: () => import("./mastra.mjs"),
};
const { open } = await enginesByName[engine]();
const app = await open(pool, id, phase === "setup");
await pool.query("SELECT 1");
const start = performance.now();
const cpu = process.cpuUsage();
let writes = 0;
function finish(stop) {
  const used = process.cpuUsage(cpu);
  const report = {
    phase,
    ms: performance.now() - start,
    cpuUs: used.user + used.system,
    peakKiB: process.resourceUsage().maxRSS,
    writes,
  };
  process.stdout.write(JSON.stringify(report) + "\n", () =>
    process.exit(stop ? 77 : 0),
  );
}
async function run() {
  if (phase === "setup") {
    await pool.query(
      "CREATE TABLE review_receipts (operation text PRIMARY KEY,digest text NOT NULL)",
    );
    return false;
  }
  if (phase === "first") {
    await app.start(initial(id));
    const first = await app.read();
    assert.deepEqual(first, expected(id, 0));
    const revise = decision(id, 1);
    approveInput(first, revise);
    await app.decide(revise);
    if (scenario === "draft-exit") return true;
  }
  if (!(phase === "restart" && scenario === "receipt-exit")) {
    const current = await app.read();
    assert.deepEqual(current, expected(id, 1));
    const yes = decision(id, 2);
    assert.throws(() => approveInput(current, { ...yes, version: 1 }));
    assert.throws(() =>
      approveInput(current, { ...yes, reviewer: "unassigned" }),
    );
    assert.throws(() => approveInput(current, { ...yes, hash: "wrong-hash" }));
    approveInput(current, yes);
    await app.decide(yes);
    writes += await deliver(pool, id, await app.read());
    if (scenario === "receipt-exit") return true;
  }
  writes += await deliver(pool, id, await app.read());
  return false;
}
finish(await run());
