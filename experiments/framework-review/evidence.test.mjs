import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { summarize } from "./summarize.mjs";

const reports = await Promise.all(
  [1, 2].map(async (n) =>
    JSON.parse(
      await readFile(
        new URL(`./results/round-${n}.json`, import.meta.url),
        "utf8",
      ),
    ),
  ),
);
test("recorded results bind sources, ordered matched trials and receipt counts", async () => {
  const summary = await summarize(reports);
  assert.equal(summary.length, 9);
  assert.ok(summary.every((row) => row.cases === 36 && row.receipts === 36));
  assert.equal(
    summary.reduce((n, row) => n + row.restarts, 0),
    216,
  );
});
test("incomplete or inconsistent reports cannot become successful evidence", async () => {
  for (const change of [
    (r) => (r.status = "incomplete"),
    (r) => (r.hashes["package-lock.json"] = "wrong"),
    (r) => r.trials.pop(),
    (r) => (r.trials[0].engine = r.trials[1].engine),
    (r) => r.trials[0].workMs++,
    (r) =>
      (r.trials.find((t) => t.scenario === "receipt-exit").restart.writes = 1),
    (r) => (r.trials.find((t) => t.scenario === "draft-exit").restart = null),
  ]) {
    const copy = structuredClone(reports[0]);
    change(copy);
    await assert.rejects(summarize([copy]));
  }
});
