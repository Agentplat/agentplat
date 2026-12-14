import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import {
  benchmarkRevision,
  measureWorkload,
  summarizeDurations,
} from "../scripts/mesh-benchmark-measurement.mjs";

const profile = {
  samples: 2,
  warmupSamples: 1,
  operationsPerSample: 4,
  concurrency: 2,
};

test("async operations reach the configured bound and warmup stays out of measured totals", async () => {
  let active = 0;
  let peak = 0;
  let called = 0;
  const report = await measureWorkload({
    id: "overlap",
    profile,
    inputBytes: 12,
    async operation() {
      called += 1;
      peak = Math.max(peak, ++active);
      await setImmediate();
      active -= 1;
    },
  });
  assert.equal(called, 12);
  assert.equal(peak, 2);
  assert.equal(report.observedMaxInFlight, peak);
  assert.ok(
    report.samples.every(
      ({ observedMaxInFlight }) => observedMaxInFlight === peak,
    ),
  );
  assert.equal(report.completedOperations, 8);
  assert.equal(report.completedBatchTime.count, 2);
  assert.equal(report.failure, null);
});

test("synchronous operations cannot claim asynchronous concurrency", async () => {
  const report = await measureWorkload({
    id: "sync",
    profile,
    inputBytes: 0,
    operation() {},
  });
  assert.equal(report.observedMaxInFlight, 1);
  assert.equal(report.failure.reason, "concurrency_target_not_reached");
});

test("only the measured phase can satisfy the concurrency target", async () => {
  const report = await measureWorkload({
    id: "warmup-only-overlap",
    profile,
    inputBytes: 0,
    operation({ phase }) {
      if (phase === "warmup") return setImmediate();
    },
  });
  assert.equal(report.warmup[0].observedMaxInFlight, 2);
  assert.equal(report.observedMaxInFlight, 1);
  assert.equal(report.failure.reason, "concurrency_target_not_reached");
});

test("latency, batch time and throughput have distinct denominators without rounding", async () => {
  let time = 0;
  const report = await measureWorkload({
    id: "clock",
    profile: { ...profile, operationsPerSample: 2, concurrency: 1 },
    inputBytes: 0,
    clock: () => time,
    operation({ phase, operationIndex }) {
      time += phase === "warmup" ? 10_000 : operationIndex + 0.125;
    },
  });
  assert.deepEqual(report.operationLatency, {
    count: 4,
    p50Ms: 0.125,
    p95Ms: 1.125,
    p99Ms: 1.125,
  });
  assert.deepEqual(report.completedBatchTime, {
    count: 2,
    p50Ms: 1.25,
    p95Ms: 1.25,
    p99Ms: 1.25,
  });
  assert.equal(report.throughputOperationsPerSecond, 1_600);
  assert.deepEqual(summarizeDurations([]), {
    count: 0,
    p50Ms: null,
    p95Ms: null,
    p99Ms: null,
  });
});

test("a failed sample drains pending work and retains progress with a sanitized reason", async () => {
  const report = await measureWorkload({
    id: "failure",
    profile,
    inputBytes: 12,
    async operation({ phase, index, operationIndex }) {
      if (phase === "measurement" && index === 1 && operationIndex === 0) {
        throw new Error("private backend details");
      }
      await setImmediate();
    },
  });
  assert.deepEqual(report.failure, {
    phase: "measurement",
    sampleIndex: 1,
    operationIndex: 0,
    reason: "operation_failed",
  });
  assert.equal(report.errorCount, 1);
  assert.equal(report.samples[1].startedOperations, 2);
  assert.equal(report.samples[1].operationDurationsMs.length, 1);
  assert.equal(report.completedOperations, 5);
  assert.equal(report.completedBatchTime.count, 1);
  assert.doesNotMatch(JSON.stringify(report), /private backend details/);
});

test("adjacent existing commits produce distinct provenance and CI rejects a mismatched SHA", async () => {
  const root = await mkdtemp(join(tmpdir(), "mesh-benchmark-revision-"));
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  const checkout = (...args) => git("-C", root, ...args);
  try {
    const current = git("rev-parse", "HEAD");
    const parent = git("rev-parse", "HEAD^");
    git(
      "clone",
      "--quiet",
      "--shared",
      "--no-checkout",
      git("rev-parse", "--show-toplevel"),
      root,
    );
    checkout("sparse-checkout", "set", "docs/agent-mesh");
    checkout("switch", "--quiet", "--detach", parent);
    const first = benchmarkRevision(root, parent, parent);
    checkout("switch", "--quiet", "--detach", current);
    const second = benchmarkRevision(root, current, current);
    assert.equal(first.gitCommit, parent);
    assert.equal(second.gitCommit, current);
    assert.notEqual(first.ciCommit, second.ciCommit);
    assert.throws(
      () => benchmarkRevision(root, undefined, parent),
      /does not match/,
    );
    await writeFile(join(root, "untracked-test-file"), "local edit");
    assert.equal(benchmarkRevision(root).dirty, true);
    assert.throws(
      () => benchmarkRevision(root, undefined, current),
      /clean checkout/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
