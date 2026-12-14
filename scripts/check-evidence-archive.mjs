import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

const [receipt, archive] = process.argv.slice(2);
const sha256 = /^[a-f0-9]{64}$/;
const revision = /^[a-f0-9]{40}$/;

class Digest extends Transform {
  bytes = 0;
  #hash = createHash("sha256");

  _transform(chunk, _encoding, callback) {
    this.bytes += chunk.length;
    this.#hash.update(chunk);
    callback(null, chunk);
  }

  finish() {
    return { bytes: this.bytes, sha256: this.#hash.digest("hex") };
  }
}

function date(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
function file(value) {
  return (
    Number.isSafeInteger(value?.bytes) &&
    value.bytes >= 0 &&
    typeof value.sha256 === "string" &&
    sha256.test(value.sha256)
  );
}
function location(value) {
  if (
    typeof value !== "string" ||
    !/^https:\/\/[^/?#\s]+\/[^?#\s]+$/.test(value)
  )
    return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}
function match(label, actual, expected) {
  if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256) {
    throw new Error(`${label} byte count or SHA-256 differs from the receipt.`);
  }
}

try {
  if (!receipt || !archive || process.argv.length !== 4) {
    throw new Error(
      "Usage: node scripts/check-evidence-archive.mjs RECEIPT.json ARTIFACT.gz",
    );
  }
  const metadata = JSON.parse(await readFile(receipt, "utf8"));
  if (
    metadata.schemaVersion !== 1 ||
    metadata.format !== "gzip" ||
    typeof metadata.sourceCommit !== "string" ||
    !revision.test(metadata.sourceCommit) ||
    typeof metadata.artifactId !== "string" ||
    !/^[a-z0-9][a-z0-9._-]*$/.test(metadata.artifactId) ||
    !location(metadata.archiveLocation) ||
    !date(metadata.archivedOn) ||
    !date(metadata.retainThrough) ||
    metadata.retainThrough <= metadata.archivedOn ||
    !file(metadata.compressed) ||
    !file(metadata.restored)
  ) {
    throw new Error(
      "Invalid archive receipt. See docs/research/evidence-archives.md.",
    );
  }
  const compressed = new Digest();
  const restored = new Digest();
  const discard = new Writable({
    write(_chunk, _encoding, callback) {
      callback();
    },
  });
  await pipeline(
    createReadStream(archive),
    compressed,
    createGunzip(),
    restored,
    discard,
  );
  match("Compressed archive", compressed.finish(), metadata.compressed);
  match("Restored artifact", restored.finish(), metadata.restored);
  console.log(
    `Verified compressed and recovered bytes for ${metadata.artifactId}; retention through ${metadata.retainThrough}.`,
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
