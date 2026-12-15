import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { engines, scenarios, order } from "./contract.mjs";

export async function summarize(reports) {
  assert.ok(reports.length);
  const files = [
    "package-lock.json",
    "contract.mjs",
    "measure.mjs",
    "worker.mjs",
    ...engines.map((name) => name + ".mjs"),
  ];
  const hashes = Object.fromEntries(
    await Promise.all(
      files.map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(new URL(file, import.meta.url)))
          .digest("hex"),
      ]),
    ),
  );
  const samples = [];
  for (const report of reports) {
    for (const key of ["platform", "arch", "postgres", "node"]) {
      assert.ok(typeof report[key] === "string" && report[key].length > 0);
      assert.equal(
        report[key],
        reports[0][key],
        "Summarize each environment separately",
      );
    }
    assert.equal(report.status, "passed");
    assert.equal(report.rounds, 18);
    assert.deepEqual(report.hashes, hashes, "Source or lockfile changed");
    assert.equal(
      report.trials.length,
      engines.length * scenarios.length * report.rounds,
    );
    const groups = new Map();
    for (const trial of report.trials) {
      const { first, restart, scenario, engine, id } = trial;
      assert.ok(engines.includes(engine) && scenarios.includes(scenario));
      assert.equal(first.phase, "first");
      assert.equal(first.writes, scenario === "draft-exit" ? 0 : 1);
      if (scenario === "revision") assert.equal(restart, null);
      else {
        assert.equal(restart.phase, "restart");
        assert.equal(restart.writes, scenario === "draft-exit" ? 1 : 0);
      }
      for (const phase of [first, restart].filter(Boolean)) {
        for (const key of ["ms", "elapsed", "cpuUs", "peakKiB"])
          assert.ok(Number.isFinite(phase[key]) && phase[key] >= 0);
        assert.ok(phase.elapsed >= phase.ms);
      }
      assert.equal(trial.workMs, first.ms + (restart?.ms ?? 0));
      assert.equal(trial.endToEndMs, first.elapsed + (restart?.elapsed ?? 0));
      assert.equal(trial.cpuUs, first.cpuUs + (restart?.cpuUs ?? 0));
      assert.equal(
        trial.peakKiB,
        Math.max(first.peakKiB, restart?.peakKiB ?? 0),
      );
      const key = scenario + "/" + id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(engine);
      samples.push(trial);
    }
    for (const scenario of scenarios)
      for (let i = 0; i < report.rounds; i++)
        assert.deepEqual(
          groups.get(scenario + "/" + scenario + "-" + (i + 1)),
          order(i, scenario),
          "Unmatched or reordered block",
        );
  }
  return scenarios.flatMap((scenario) =>
    engines.map((engine) => {
      const group = samples.filter(
        (x) => x.scenario === scenario && x.engine === engine,
      );
      const median = (key) => {
        const sorted = group.map((x) => x[key]).sort((a, b) => a - b);
        const m = sorted.length / 2;
        return (sorted[m - 1] + sorted[m]) / 2;
      };
      return {
        scenario,
        engine,
        cases: group.length,
        restarts: group.filter((t) => t.restart).length,
        receipts: group.reduce(
          (n, t) => n + t.first.writes + (t.restart?.writes ?? 0),
          0,
        ),
        workMs: median("workMs"),
        endToEndMs: median("endToEndMs"),
        nodeCpuMs: median("cpuUs") / 1000,
        peakMiB: median("peakKiB") / 1024,
      };
    }),
  );
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const reports = await Promise.all(
    process.argv
      .slice(2)
      .map(async (file) => JSON.parse(await readFile(file, "utf8"))),
  );
  console.log(JSON.stringify(await summarize(reports), null, 2));
}
