import test from "node:test";
import assert from "node:assert/strict";
import { runCase } from "../experiments/accepted-task-cost/recovery.mjs";

for (const storage of ["memory", "sqlite"]) {
  test(`purchase review recovery preserves the approval boundary with ${storage}`, async () => {
    for (const scenario of ["normal", "revision", "interrupted"]) {
      const result = await runCase(storage, scenario);
      const lost = storage === "memory" && scenario === "interrupted";
      assert.equal(result.repeatedApprovals, lost ? 1 : 0);
      assert.equal(result.firstResumeApplied, !lost);
      assert.ok(result.dbBytes > 0);
    }
  });
}
