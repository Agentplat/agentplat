import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { engines, scenarios, draft, order, orders } from "./contract.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const smoke = process.argv[2] === "--smoke";
assert.ok(
  process.argv.length === (smoke ? 3 : 2),
  "Use --smoke or no arguments",
);
const rounds = smoke ? 1 : 18;

const digest = async (name) =>
  createHash("sha256")
    .update(await readFile(join(here, name)))
    .digest("hex");
const report = {
  scope: "synthetic",
  status: "incomplete",
  rounds,
  order: orders,
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  hashes: Object.fromEntries(
    await Promise.all(
      [
        "package-lock.json",
        "contract.mjs",
        "measure.mjs",
        "worker.mjs",
        ...engines.map((n) => n + ".mjs"),
      ].map(async (name) => [name, await digest(name)]),
    ),
  ),
  trials: [],
};
const directory = await mkdtemp("/tmp/review-pg-");
const data = join(directory, "data");
// Explicit local socket, no inherited database, cloud or tracing credentials.
const env = {
  PATH: process.env.PATH,
  LC_ALL: "C",
  PGHOST: directory,
  PGPORT: "5432",
  PGUSER: "review",
  PGDATABASE: "postgres",
  MASTRA_TELEMETRY_DISABLED: "1",
  LANGSMITH_TRACING: "false",
};
const pg = (name, ...args) =>
  execFileSync(name, args, {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60000,
  });
let started = false;
function worker(engine, scenario, id, phase) {
  const start = performance.now();
  const child = spawnSync(
    process.execPath,
    ["worker.mjs", engine, scenario, id, phase],
    { cwd: here, env, encoding: "utf8", timeout: 60000 },
  );
  const elapsed = performance.now() - start;
  const stop = phase === "first" && scenario !== "revision";
  if (child.status !== (stop ? 77 : 0)) {
    console.error(child.stderr.slice(-2000));
    throw Error(`${engine} ${scenario} ${phase} exited ${child.status}`);
  }
  const sample = JSON.parse(child.stdout.trim());
  assert.equal(sample.phase, phase);
  return { ...sample, elapsed };
}

function execute(engine, scenario, id) {
  const first = worker(engine, scenario, id, "first");
  const restart =
    scenario === "revision" ? null : worker(engine, scenario, id, "restart");
  assert.equal(first.writes, scenario === "draft-exit" ? 0 : 1);
  if (restart) assert.equal(restart.writes, scenario === "draft-exit" ? 1 : 0);
  return {
    engine,
    scenario,
    id,
    first,
    restart,
    peakKiB: Math.max(first.peakKiB, restart?.peakKiB ?? 0),
    workMs: first.ms + (restart?.ms ?? 0),
    endToEndMs: first.elapsed + (restart?.elapsed ?? 0),
    cpuUs: first.cpuUs + (restart?.cpuUs ?? 0),
  };
}

function summarize() {
  return engines.flatMap((engine) =>
    scenarios.map((scenario) => {
      const trials = report.trials.filter(
        (t) => t.scenario === scenario && t.engine === engine,
      );
      assert.equal(trials.length, rounds);
      function median(key) {
        const sorted = trials.map((t) => t[key]).sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
      }
      return {
        engine,
        scenario,
        completed: trials.length,
        medianWorkMs: median("workMs"),
        medianEndToEndMs: median("endToEndMs"),
        medianPeakKiB: median("peakKiB"),
        medianNodeCpuUs: median("cpuUs"),
      };
    }),
  );
}

try {
  pg(
    "initdb",
    "-D",
    data,
    "-U",
    "review",
    "--auth-local=trust",
    "--auth-host=reject",
    "-E",
    "UTF8",
    "--locale=C",
  );
  pg(
    "pg_ctl",
    "-D",
    data,
    "-l",
    join(directory, "server.log"),
    "-o",
    `-c listen_addresses='' -k ${directory} -p 5432`,
    "-w",
    "start",
  );
  started = true;
  report.postgres = pg("psql", "-XAt", "-c", "SHOW server_version").trim();
  for (const engine of engines) {
    pg("createdb", "bench_" + engine);
    worker(engine, "setup", "initialize", "setup");
  }
  function bytes(engine) {
    return Number(
      pg(
        "psql",
        "-XAt",
        "-d",
        "bench_" + engine,
        "-c",
        "SELECT pg_database_size(current_database())",
      ).trim(),
    );
  }
  const size = () =>
    Object.fromEntries(engines.map((name) => [name, bytes(name)]));
  report.initialDatabaseBytes = size();
  // Rotate scenario and engine order. One untimed warmup per cell checks setup.
  for (let i = -1; i < rounds; i++) {
    for (let j = 0; j < scenarios.length; j++) {
      const scenario = scenarios[(j + i + scenarios.length) % scenarios.length];
      const id = scenario + "-" + (i + 1);
      for (const engine of order(i, scenario)) {
        report.active = { engine, scenario, id };
        const trial = execute(engine, scenario, id);
        if (i >= 0) report.trials.push(trial);
      }
    }
    if (i === -1) report.warmDatabaseBytes = size();
    console.error(`Finished ${i + 1}/${rounds}`);
  }
  for (const engine of engines) {
    const receipts = JSON.parse(
      pg(
        "psql",
        "-XAt",
        "-d",
        "bench_" + engine,
        "-c",
        "SELECT json_object_agg(operation,digest) FROM review_receipts",
      ),
    );
    assert.equal(Object.keys(receipts).length, (rounds + 1) * scenarios.length);
    for (const scenario of scenarios)
      for (let i = 0; i <= rounds; i++) {
        const id = scenario + "-" + i;
        assert.equal(receipts[id + "-apply"], draft(id, 2).hash);
      }
  }
  report.finalDatabaseBytes = size();
  delete report.active;
  report.summary = summarize();
  report.status = "passed";
} finally {
  console.log(JSON.stringify(report, null, 2));
  if (started) pg("pg_ctl", "-D", data, "-m", "fast", "-w", "stop");
  await rm(directory, { recursive: true, force: true });
}
