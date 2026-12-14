import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL(
    "../scripts/summarize-room-planner-qualification.mjs",
    import.meta.url,
  ),
);
const checkout = fileURLToPath(new URL("../", import.meta.url));
const development = "2026-01-01-fixture1";
const holdout = "2026-01-02-fixture2";
const stem = `qualification-${development}-${holdout}`;
const digest = (data) => createHash("sha256").update(data).digest("hex");
const run = (directory) =>
  spawnSync(process.execPath, [script, directory, development, holdout], {
    encoding: "utf8",
  });

async function fixture(root) {
  const packageBytes = Buffer.from("synthetic package bytes");
  const artifact = "agentplat-fixture-1.0.0.tgz";
  const cohortDigest = digest("synthetic cohort");
  const packageDirectory = join(root, "cohorts", cohortDigest);
  await mkdir(packageDirectory, { recursive: true });
  await writeFile(join(packageDirectory, artifact), packageBytes);
  await writeFile(
    join(root, "qualification-budget.json"),
    JSON.stringify({ calls: [], limitMicros: 0 }),
  );
  for (const id of [development, holdout]) {
    const dir = join(root, "qualification", id);
    await mkdir(dir, { recursive: true });
    const records = {
      summary: { pilotGates: [], evidenceBoundary: "Synthetic custody test" },
      details: {},
      protocol: { consumer: [] },
      cohort: {
        cohortDigest,
        revision: "1".repeat(40),
        dirty: false,
        packages: [
          {
            name: "@agentplat/fixture",
            version: "1.0.0",
            artifact,
            sha256: digest(packageBytes),
          },
        ],
      },
    };
    for (const [name, value] of Object.entries(records)) {
      await writeFile(join(dir, `${name}.json`), JSON.stringify(value));
    }
  }
}

test("custody output names match the archive, bind its bytes, and cannot overwrite it", async () => {
  const root = await mkdtemp(join(tmpdir(), "planner-custody-fixture-"));
  try {
    await fixture(root);
    const created = run(root);
    assert.equal(created.status, 0, created.stderr);
    const manifest = JSON.parse(
      await readFile(join(root, `${stem}.json`), "utf8"),
    );
    assert.equal(manifest.qualification.archiveFile, `${stem}.tar.gz`);
    const archive = join(root, manifest.qualification.archiveFile);
    const contents = await readFile(archive);
    assert.equal(manifest.qualification.archiveSha256, digest(contents));
    assert.notEqual(run(root).status, 0);
    assert.deepEqual(await readFile(archive), contents);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("custody rejects the public checkout and linked campaign files", async () => {
  const checkoutAttempt = run(checkout);
  assert.notEqual(checkoutAttempt.status, 0);
  assert.match(checkoutAttempt.stderr, /outside the public checkout/u);

  const root = await mkdtemp(join(tmpdir(), "planner-custody-symlink-"));
  try {
    await fixture(root);
    await symlink(
      join(root, "qualification-budget.json"),
      join(root, "qualification", development, "linked.json"),
    );
    const linkedAttempt = run(root);
    assert.notEqual(linkedAttempt.status, 0);
    assert.match(linkedAttempt.stderr, /must be regular files or directories/u);
    await assert.rejects(readFile(join(root, `${stem}.tar.gz`)), {
      code: "ENOENT",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
