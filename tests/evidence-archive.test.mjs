import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const check = fileURLToPath(
  new URL("../scripts/check-evidence-archive.mjs", import.meta.url),
);
const describe = (bytes) => ({
  bytes: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
});

test("evidence archive checks compressed and recovered bytes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "evidence-archive-"));
  try {
    const archive = join(dir, "artifact.gz");
    const receipt = join(dir, "receipt.json");
    const original = Buffer.from("synthetic evidence payload\n");
    const compressed = gzipSync(original);
    const metadata = {
      schemaVersion: 1,
      format: "gzip",
      artifactId: "synthetic",
      sourceCommit: "a".repeat(40),
      archiveLocation: "https://example.org/evidence/v1/artifact.gz",
      archivedOn: "2026-12-12",
      retainThrough: "2027-12-12",
      compressed: describe(compressed),
      restored: describe(original),
    };
    await writeFile(archive, compressed);

    async function verify() {
      await writeFile(receipt, JSON.stringify(metadata));
      return spawnSync(process.execPath, [check, receipt, archive], {
        encoding: "utf8",
      });
    }

    const verified = await verify();
    assert.equal(verified.status, 0, verified.stderr);
    assert.match(verified.stdout, /Verified compressed and recovered bytes/);

    metadata.restored.sha256 = "0".repeat(64);
    const wrongPayload = await verify();
    assert.equal(wrongPayload.status, 1);
    assert.match(
      wrongPayload.stderr,
      /Restored artifact byte count or SHA-256 differs/,
    );

    metadata.restored = describe(original);
    await writeFile(archive, compressed.subarray(0, -1));
    const truncated = await verify();
    assert.equal(truncated.status, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
