import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const sourceByLevel = {
  1: ["spec/schemas/room.schema.json", "spec/fixtures/valid/handoff.json"],
  2: [
    "spec/schemas/artifact.schema.json",
    "spec/schemas/handoff.schema.json",
    "spec/schemas/memory-scope.schema.json",
  ],
  3: ["docs/collective-runtime/governed-collective-runtime-v1.md"],
  4: ["docs/specification/agent-mesh-v1.md"],
};
const suitesByLevel = {
  1: ["tests/room-export-v1.test.mjs", "tests/rooms.test.mjs"],
  2: [
    "tests/spec-v1-level-2.test.mjs",
    "packages/artifacts/tests/artifacts.test.mjs",
    "tests/rooms-handoff.test.mjs",
    "tests/rooms-memory-revisions.test.mjs",
  ],
  3: ["tests/collective-runtime.test.mjs"],
  4: [
    "tests/mesh-conformance.test.mjs",
    "tests/mesh-reducer.test.mjs",
    "tests/mesh-assignment.test.mjs",
    "tests/mesh-allocation.test.mjs",
    "tests/mesh-recovery.test.mjs",
    "tests/mesh-alpha2-resilience.test.mjs",
  ],
};
const args = process.argv.slice(2);
const levels = args.length === 0 ? Object.keys(suitesByLevel) : [args[1]];
if (
  args.length !== 0 &&
  (args.length !== 2 ||
    args[0] !== "--level" ||
    !Object.hasOwn(suitesByLevel, args[1]))
) {
  throw new Error("Usage: verify-agentplat-conformance.mjs [--level 1|2|3|4]");
}

for (const level of levels) {
  for (const file of sourceByLevel[level]) {
    if (!existsSync(file))
      throw new Error(`Level ${level} missing conformance source: ${file}`);
  }
  console.log(`AgentPlat V1 Level ${level} conformance`);
  execFileSync(
    process.execPath,
    ["--test", "--test-concurrency=1", ...suitesByLevel[level]],
    { stdio: "inherit" },
  );
}
