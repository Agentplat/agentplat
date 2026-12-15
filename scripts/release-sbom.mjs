import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { RELEASE_ARTIFACT_MANIFEST } from "./prepare-npm-release-artifacts.mjs";
import { validateReleaseArtifactManifest, verifyReleaseArtifactFiles } from "./stage-npm-release-artifacts.mjs";

const [artifactDirectory, consumerDirectory, outputDirectory, ...extra] = process.argv.slice(2);
assert.ok(artifactDirectory && consumerDirectory && outputDirectory && !extra.length,
  "Usage: node scripts/release-sbom.mjs ARTIFACT_DIRECTORY CONSUMER_DIRECTORY NEW_OUTPUT_DIRECTORY");

const artifactBytes = await readFile(path.join(artifactDirectory, RELEASE_ARTIFACT_MANIFEST));
const manifest = JSON.parse(artifactBytes);
const sourceCatalog = JSON.parse(execFileSync("git",
  ["show", `${manifest.sourceCommit}:config/public-packages.json`], { encoding: "utf8" }));
const cohort = sourceCatalog.packages.filter(({ publish }) => publish).map(({ name }) => name).sort();
validateReleaseArtifactManifest(manifest, {
  expectedCommit: manifest.sourceCommit,
  expectedDistTag: "latest",
  expectedPackageNames: cohort,
});
assert.equal(manifest.scope, "all");
const packed = await verifyReleaseArtifactFiles({ artifactDirectory, manifest, environment: process.env });

const properties = (fields) => Object.entries(fields).map(([name, value]) => ({
  name: `agentplat:${name}`,
  value: String(value),
}));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sha512Hex = (integrity) => Buffer.from(integrity.slice(7), "base64").toString("hex");
const declared = {
  bomFormat: "CycloneDX",
  specVersion: "1.6",
  version: 1,
  metadata: {
    component: { type: "framework", name: "AgentPlat", version: manifest.releaseVersion },
    properties: properties({
      sourceCommit: manifest.sourceCommit,
      manifestDigest: manifest.manifestDigest,
      view: "packed declarations",
    }),
  },
  components: packed.map((pkg, index) => {
    const { integrity } = manifest.artifacts[index];
    const fields = {};
    if (pkg.license) fields.declaredLicense = pkg.license;
    for (const kind of ["dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta",
      "devDependencies", "bundleDependencies", "bundledDependencies"]) {
      if (pkg[kind]) fields[kind] = JSON.stringify(pkg[kind]);
    }
    return {
      type: "library",
      group: "@agentplat",
      name: pkg.name.split("/")[1],
      version: pkg.version,
      "bom-ref": `${pkg.name}@${pkg.version}`,
      hashes: [{ alg: "SHA-512", content: sha512Hex(integrity) }],
      ...(pkg.license ? { licenses: [{ license: { name: pkg.license } }] } : {}),
      properties: properties(fields),
    };
  }),
};

const consumerBytes = await readFile(path.join(consumerDirectory, "package.json"));
const lockBytes = await readFile(path.join(consumerDirectory, "package-lock.json"));
const consumer = JSON.parse(consumerBytes);
const lock = JSON.parse(lockBytes);
assert.equal(lock.lockfileVersion, 3);
const expectedDependencies = Object.fromEntries(cohort.map((name) => [name, manifest.releaseVersion]));
assert.deepEqual(consumer.dependencies, expectedDependencies, "Reference consumer must pin the full cohort");
assert.deepEqual(lock.packages[""].dependencies, expectedDependencies);
assert.ok(!consumer.workspaces && !consumer.overrides && !consumer.devDependencies &&
  !consumer.optionalDependencies && !consumer.peerDependencies,
"Reference consumer must contain only the coordinated runtime cohort");
const byName = new Map(manifest.artifacts.map((entry) => [entry.name, entry]));
for (const artifact of manifest.artifacts) {
  assert.equal(lock.packages[`node_modules/${artifact.name}`]?.integrity, artifact.integrity,
    `Reference consumer must resolve exact bytes for ${artifact.name}`);
}
for (const [location, entry] of Object.entries(lock.packages)) {
  if (!location) continue;
  assert.ok(location.startsWith("node_modules/") && !location.split("/").includes(".."),
    "Reference lockfile must contain only portable module paths");
  const resolvedUrl = new URL(entry.resolved);
  assert.ok(!entry.link && resolvedUrl.origin === "https://registry.npmjs.org" &&
    !resolvedUrl.username && !resolvedUrl.password && !resolvedUrl.search && !resolvedUrl.hash,
  `Non-registry resolution for ${location}`);
  assert.ok(entry.integrity, `Missing lockfile integrity for ${location}`);
  const name = entry.name ?? location.split("node_modules/").at(-1);
  if (name.startsWith("@agentplat/")) {
    assert.equal(entry.integrity, byName.get(name)?.integrity, `Mixed AgentPlat cohort for ${name}`);
  }
}

const runNpm = (args) => execFileSync("npm", args, {
  cwd: consumerDirectory,
  encoding: "utf8",
  maxBuffer: 32 * 1024 * 1024,
  env: { PATH: process.env.PATH },
});
const sbomArgs = ["sbom", "--package-lock-only", "--sbom-format=cyclonedx", "--omit=dev",
  "--ignore-scripts", "--globalconfig=/dev/null", "--userconfig=/dev/null/no-user-config"];
const resolved = JSON.parse(runNpm(sbomArgs));
assert.equal(resolved.bomFormat, "CycloneDX");
assert.ok(Array.isArray(resolved.components));
for (const artifact of manifest.artifacts) {
  const purl = `pkg:npm/${artifact.name.split("/").map(encodeURIComponent).join("/")}@${artifact.version}`;
  assert.ok(resolved.components.some((component) => component.purl === purl &&
    component.hashes?.some(({ alg, content }) =>
      alg === "SHA-512" && content === sha512Hex(artifact.integrity))),
  `Missing exact resolved SBOM component ${artifact.name}`);
}
resolved.metadata.properties ??= [];
resolved.metadata.properties.push(...properties({
  sourceCommit: manifest.sourceCommit,
  manifestDigest: manifest.manifestDigest,
  lockfileSha256: sha256(lockBytes),
  consumerManifestSha256: sha256(consumerBytes),
}));

const files = {
  "declared.cdx.json": JSON.stringify(declared, null, 2) + "\n",
  "reference.cdx.json": JSON.stringify(resolved, null, 2) + "\n",
  "package.json": consumerBytes,
  "package-lock.json": lockBytes,
};
const evidence = {
  version: manifest.releaseVersion,
  sourceCommit: manifest.sourceCommit,
  manifestDigest: manifest.manifestDigest,
  artifactManifestSha256: sha256(artifactBytes),
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  npm: runNpm(["--version"]).trim(),
  sbomArgs,
  files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha256(bytes)])),
};
await mkdir(outputDirectory);
for (const [name, bytes] of Object.entries(files)) {
  await writeFile(path.join(outputDirectory, name), bytes, { flag: "wx" });
}
await writeFile(path.join(outputDirectory, "inventory-evidence.json"),
  JSON.stringify(evidence, null, 2) + "\n", { flag: "wx" });
