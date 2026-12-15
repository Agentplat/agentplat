import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const readConfig = async (name) =>
  JSON.parse(await readFile(new URL(`config/${name}.json`, root)));
const [catalog, mapping] = await Promise.all([
  readConfig("collective-capability-evidence-v1"),
  readConfig("collective-capability-behavior-checks-v1"),
]);
assert.equal(mapping.schemaVersion, 1);
assert.equal(mapping.catalogId, catalog.catalogId);
assert.equal(mapping.baselineDigest, catalog.baselineDigest);
assert.deepEqual(
  mapping.entries.map(({ capabilityId }) => capabilityId),
  catalog.capabilities.map(({ capabilityId }) => capabilityId),
);

const requested = new Set(process.argv.slice(2));
for (const id of requested) {
  assert.ok(
    mapping.entries.some(({ capabilityId }) => capabilityId === id),
    `Unknown capability: ${id}`,
  );
}
const entries = mapping.entries.filter(
  ({ capabilityId }) => requested.size === 0 || requested.has(capabilityId),
);
let failures = 0;
for (const entry of entries) {
  assert.match(
    entry.file,
    /^(?:tests|packages\/[a-z0-9-]+\/tests)\/[a-z0-9-]+\.test\.mjs$/u,
  );
  for (const name of new Set([entry.contract, entry.negative])) {
    assert.ok(typeof name === "string" && name.length > 0);
    const literal = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const result = spawnSync(
      process.execPath,
      [
        "--test",
        "--test-reporter=tap",
        `--test-name-pattern=^${literal}$`,
        entry.file,
      ],
      { cwd: root, encoding: "utf8", timeout: 30_000, maxBuffer: 512_000 },
    );
    if (
      result.status !== 0 ||
      !result.stdout?.split("\n").includes(`ok 1 - ${name}`) ||
      !/^# pass 1$/mu.test(result.stdout ?? "") ||
      !/^# skipped 0$/mu.test(result.stdout ?? "")
    ) {
      failures += 1;
      process.stderr.write(
        `${entry.capabilityId}: expected one passing test: ${name}\n`,
      );
      process.stderr.write(result.stdout ?? "");
      process.stderr.write(result.stderr ?? "");
    }
  }
}
if (failures) process.exitCode = 1;
else
  console.log(
    `Collective capability behavior checks passed for ${entries.length} catalog entries`,
  );
