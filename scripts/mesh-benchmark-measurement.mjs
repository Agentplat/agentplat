import { execFileSync } from "node:child_process";

export function benchmarkRevision(root, candidateCommit, ciCommit) {
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const gitCommit = git("rev-parse", "--verify", "HEAD");
  for (const expected of [candidateCommit, ciCommit]) {
    if (expected !== undefined && expected !== gitCommit) {
      throw new Error(
        "Benchmark revision does not match the checked-out commit",
      );
    }
  }
  const dirty = git("status", "--porcelain", "--untracked-files=normal") !== "";
  if (ciCommit !== undefined && dirty) {
    throw new Error("CI benchmark requires a clean checkout");
  }
  return { gitCommit, ciCommit: ciCommit ?? null, dirty };
}

export function summarizeDurations(durations) {
  const sorted = durations.toSorted((left, right) => left - right);
  const percentile = (fraction) =>
    sorted[Math.ceil(sorted.length * fraction) - 1] ?? null;
  return {
    count: sorted.length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
  };
}

export async function measureWorkload({
  id,
  profile,
  inputBytes,
  operation,
  clock = () => performance.now(),
}) {
  const workload = {
    id,
    inputBytes,
    plannedSamples: profile.samples,
    plannedWarmupSamples: profile.warmupSamples,
    operationsPerSample: profile.operationsPerSample,
    configuredConcurrency: profile.concurrency,
    warmup: [],
    samples: [],
    failure: null,
    errorCount: 0,
  };
  let inFlight = 0;
  let totalStarted = 0;
  for (const [phase, count, batches] of [
    ["warmup", profile.warmupSamples, workload.warmup],
    ["measurement", profile.samples, workload.samples],
  ]) {
    for (let index = 0; index < count && !workload.failure; index += 1) {
      const sample = {
        index,
        startedOperations: 0,
        observedMaxInFlight: 0,
        operationDurationsMs: [],
        failedOperations: 0,
        durationMs: null,
      };
      batches.push(sample);
      const batchStart = clock();
      const worker = async () => {
        while (
          !workload.failure &&
          sample.startedOperations < profile.operationsPerSample
        ) {
          const operationIndex = sample.startedOperations++;
          const start = clock();
          inFlight += 1;
          sample.observedMaxInFlight = Math.max(
            sample.observedMaxInFlight,
            inFlight,
          );
          try {
            const result = operation({
              phase,
              index,
              operationIndex,
              totalIndex: totalStarted++,
            });
            if (typeof result?.then === "function") await result;
            sample.operationDurationsMs.push(clock() - start);
          } catch (error) {
            sample.failedOperations += 1;
            workload.errorCount += 1;
            workload.failure ??= {
              phase,
              sampleIndex: index,
              operationIndex,
              reason:
                error?.code === "MESH_BENCHMARK_INJECTED"
                  ? "injected_failure"
                  : error?.code === "ERR_ASSERTION"
                    ? "correctness_assertion_failed"
                    : "operation_failed",
            };
          } finally {
            inFlight -= 1;
          }
        }
      };
      await Promise.all(Array.from({ length: profile.concurrency }, worker));
      sample.durationMs = clock() - batchStart;
    }
    if (workload.failure) break;
  }
  const observedMaxInFlight = Math.max(
    0,
    ...workload.samples.map((sample) => sample.observedMaxInFlight),
  );
  if (!workload.failure && observedMaxInFlight !== profile.concurrency) {
    workload.failure = { reason: "concurrency_target_not_reached" };
    workload.errorCount += 1;
  }
  const operationDurations = workload.samples.flatMap(
    ({ operationDurationsMs }) => operationDurationsMs,
  );
  const fullBatches = workload.samples.filter(
    (sample) =>
      sample.operationDurationsMs.length === profile.operationsPerSample,
  );
  const elapsedMs = workload.samples.reduce(
    (sum, sample) => sum + sample.durationMs,
    0,
  );
  return {
    ...workload,
    observedMaxInFlight,
    completedOperations: operationDurations.length,
    operationLatency: summarizeDurations(operationDurations),
    completedBatchTime: summarizeDurations(
      fullBatches.map(({ durationMs }) => durationMs),
    ),
    throughputOperationsPerSecond: elapsedMs
      ? (operationDurations.length * 1_000) / elapsedMs
      : null,
  };
}
