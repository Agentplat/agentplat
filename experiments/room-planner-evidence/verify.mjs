import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { evaluateRoomPlannerTraces } from "../../scripts/evaluate-room-planner.mjs";

const read = (name) => readFile(new URL(name, import.meta.url));
const manifest = JSON.parse(await read("manifest.json"));
assert.equal(manifest.schemaVersion, 1);
assert.equal(manifest.evidenceClass, "synthetic-evaluator-fixture");
assert.deepEqual(
  manifest.files.map(({ path }) => path),
  ["traces.json", "expected.json"],
);
const [traces, expected] = await Promise.all(
  manifest.files.map(async ({ path, sha256 }) => {
    const bytes = await read(path);
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      sha256,
      path,
    );
    return JSON.parse(bytes);
  }),
);
const result = evaluateRoomPlannerTraces(traces);
assert.deepEqual(result, expected);
assert.deepEqual(
  result.rows.map(({ completed, falseCompletion }) => [
    completed,
    falseCompletion,
  ]),
  [
    [true, false],
    [false, true],
    [true, false],
  ],
);
console.log("Verified public synthetic Planner evidence");
