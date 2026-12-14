import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadPublicPackageCatalog } from "../scripts/public-package-catalog.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const catalogPath = "config/public-packages.json";
const channels = "docs/release-channels.md";
const framework = "packages/framework/package.json";
const verifier = "scripts/verify-adoption-docs.mjs";
const catalog = await loadPublicPackageCatalog(root);
const cases = [
  {
    name: "a stale documentation version",
    file: channels,
    change: (text) =>
      text.replace(/coordinates \*\*[^*]+\*\*/, "coordinates **0.0.0**"),
    message: /docs\/release-channels\.md: expected source cohort statement/,
  },
  {
    name: "a stale documentation count",
    file: channels,
    change: (text) =>
      text.replace(
        /\*\*\d+ publishable packages\*\*/,
        "**0 publishable packages**",
      ),
    message: /docs\/release-channels\.md: expected source cohort statement/,
  },
  {
    name: "a mixed package manifest version",
    file: framework,
    change: (text) => JSON.stringify({ ...JSON.parse(text), version: "0.0.0" }),
    message: /@agentplat\/framework must use .* on release line/,
  },
  {
    name: "a missing workspace manifest",
    file: framework,
    message: /requires exactly \d+ workspace manifests/,
  },
  {
    name: "an incomplete public catalog",
    file: catalogPath,
    change: (text) =>
      JSON.stringify({
        ...JSON.parse(text),
        packages: catalog.packages.filter(
          ({ name }) => name !== "@agentplat/framework",
        ),
      }),
    message:
      /release line requires an explicitly supported package cohort|requires root version/i,
  },
];

for (const { name, file, change, message } of cases) {
  test(`adoption release check rejects ${name}`, async (t) => {
    const fixture = await mkdtemp(path.join(tmpdir(), "agentplat-adoption-"));
    t.after(() => rm(fixture, { recursive: true, force: true }));
    await mkdir(path.join(fixture, "docs/getting-started"), {
      recursive: true,
    });
    for (const relative of [
      verifier,
      "scripts/public-package-catalog.mjs",
      "scripts/release-line.mjs",
      "package.json",
      "examples/rooms-api/package.json",
      catalogPath,
      channels,
      ...catalog.packages.map(({ directory }) => `${directory}/package.json`),
    ]) {
      const destination = path.join(fixture, relative);
      await mkdir(path.dirname(destination), { recursive: true });
      await copyFile(path.join(root, relative), destination);
    }
    const changedFile = path.join(fixture, file);
    if (change) {
      const original = await readFile(changedFile, "utf8");
      const changed = change(original);
      assert.notEqual(changed, original);
      await writeFile(changedFile, changed);
    } else {
      await rm(changedFile);
    }
    const result = spawnSync(process.execPath, [path.join(fixture, verifier)], {
      encoding: "utf8",
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, message);
  });
}
