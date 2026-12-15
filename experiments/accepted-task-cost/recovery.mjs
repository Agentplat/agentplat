import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createReviewApp } from "../../examples/rooms-review/review.mjs";
import { openPurchaseWorkflow } from "../../examples/rooms-review/orchestrator.mjs";

function open(dir, storage) {
  const review = createReviewApp(
    storage === "sqlite" ? join(dir, "room.db") : ":memory:",
  );
  const host = openPurchaseWorkflow(join(dir, "host.db"), review);
  return {
    review,
    host,
    close() {
      host.close();
      review.close();
    },
  };
}

async function prepare({ host, review }, revised) {
  await host.start();
  assert.equal((await host.resume()).applied_cap, null);
  let view = await review.get("purchase");
  const original = view.revisions.at(-1).artifactApproval.id;
  if (revised) {
    view = await review.command("purchase", view.revision, {
      command: "revise",
      reason: "Limit the cap",
      requirement: 500,
    });
    await assert.rejects(
      review.command("purchase", view.revision, {
        command: "approve",
        approvalId: original,
        reason: "Old target",
      }),
      { statusCode: 409 },
    );
    assert.equal((await host.resume()).applied_cap, null);
  }
  const approvalId = view.revisions.at(-1).artifactApproval.id;
  await review.command("purchase", view.revision, {
    command: "approve",
    approvalId,
    reason: "Synthetic approval",
  });
  return approvalId;
}

export async function runCase(storage, scenario) {
  assert.ok(["sqlite", "memory"].includes(storage));
  assert.ok(["normal", "revision", "interrupted"].includes(scenario));
  const dir = await mkdtemp(join(tmpdir(), "agentplat-cost-"));
  let app;
  try {
    const start = performance.now();
    const revised = scenario !== "normal";
    let approvalId;
    if (scenario === "interrupted") {
      // The child exits after approval, without cleanup or host acknowledgement.
      const child = spawnSync(
        process.execPath,
        [fileURLToPath(import.meta.url), "worker", dir, storage],
        {
          encoding: "utf8",
          timeout: 30000,
        },
      );
      assert.equal(child.status, 77, child.stderr);
      approvalId = child.stdout.trim();
      assert.ok(approvalId);
      app = open(dir, storage);
    } else {
      app = open(dir, storage);
      approvalId = await prepare(app, revised);
    }
    const first = await app.host.resume();
    let repeatedApprovals = 0;
    if (first.stage === "awaiting_review") {
      assert.equal(first.applied_cap, null);
      assert.equal(first.decision_id, null);
      assert.equal(scenario, "interrupted");
      // A new synthetic decision is required. Do not restore authority from
      // the measurement process's copy of the old receipt identifier.
      const replacement = await prepare(app, true);
      assert.notEqual(replacement, approvalId);
      approvalId = replacement;
      repeatedApprovals++;
    }
    const final = await app.host.resume();
    assert.equal(final.stage, "applied");
    assert.equal(final.applied_cap, revised ? 500 : 800);
    assert.equal(final.decision_id, approvalId);
    assert.deepEqual(await app.host.resume(), final);
    app.close();
    app = undefined;
    const ms = performance.now() - start;
    const dbBytes =
      (await stat(join(dir, "host.db"))).size +
      (storage === "sqlite" ? (await stat(join(dir, "room.db"))).size : 0);
    return {
      ms,
      dbBytes,
      repeatedApprovals,
      firstResumeApplied: first.stage === "applied",
    };
  } finally {
    app?.close();
    await rm(dir, { recursive: true, force: true });
  }
}

async function measure() {
  const pairs = 20;
  const report = [];
  for (const scenario of ["normal", "revision", "interrupted"]) {
    const runs = { memory: [], sqlite: [] };
    for (let i = -1; i < pairs; i++) {
      for (const storage of i % 2 === 0
        ? ["memory", "sqlite"]
        : ["sqlite", "memory"]) {
        const observation = await runCase(storage, scenario);
        if (i >= 0) runs[storage].push(observation);
      }
    }
    for (const [storage, rows] of Object.entries(runs)) {
      const median = (key) => {
        const values = rows.map((r) => r[key]).sort((a, b) => a - b);
        return (values[pairs / 2 - 1] + values[pairs / 2]) / 2;
      };
      report.push({
        storage,
        scenario,
        pairs,
        medianMs: median("ms"),
        medianDbBytes: median("dbBytes"),
        firstResumeApplied: rows.filter((r) => r.firstResumeApplied).length,
        repeatedApprovals: rows.reduce((n, r) => n + r.repeatedApprovals, 0),
      });
    }
  }
  console.log(JSON.stringify({ evidenceClass: "synthetic", report }, null, 2));
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  if (process.argv[2] === "worker") {
    const app = open(process.argv[3], process.argv[4]);
    const id = await prepare(app, true);
    process.stdout.write(id, () => process.exit(77));
  } else await measure();
}
