import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  assertPublicApiCompatibility,
  createPublicApiInspector,
} from "./public-api-surface.mjs";

// Append release sources so older public contract fixtures remain executable.
export const stable1Releases = [
  ["1.0.0", "d59e59e452711c834728470f93953c93908da1a3"],
  ["1.1.0", "38389ebd84291674f8046b08a4fbf460075b28d1"],
  ["1.2.0", "5309bd3e15dae06f3aad3333d97d53dc7bdb495b"],
  ["1.3.0", "f74520d4b5103821131d081a30193d4fa811f4a7"],
  ["1.4.0", "efb6e976a98b487d7e82d05e64d6b0f7be6f22ca"],
  ["1.5.0", "a007fa9a44511a6f8e3b4998c13e542bdf51dab8"],
  ["1.5.1", "10e1d6eb4856827d2239007ad2bb734245d3f8f1"],
  ["1.6.0", "bdd09b98845cd2f3460f1c1540f97505b8a01e6d"],
  ["1.7.0", "e8f08b749d28897206543a60630b16efc31cdeaf"],
  ["1.8.0", "d2439c3295d31d3177a6388d2a8101172cf1c02e"],
  ["1.9.0", "50f14c4a910e04cd82c3ec2ff2fc9df549a48770"],
  ["1.10.0", "cc1d9b741fe0de72a04bb7541dff7794de025998"],
  ["1.11.0", "1febc7bead9d17e04da9778b894faf8bcf614600"],
  ["1.12.0", "e7ec0ce1a8f42cd059ff6a71d7e6867a7a028208"],
];
export async function compareStable1ReleaseSurfaces(root, currentRecords) {
  const temp = await mkdtemp(path.join(tmpdir(), "agentplat-stable1-surface-"));
  try {
    const checked = [];
    for (const [version, commit] of stable1Releases) {
      const directory = path.join(temp, version);
      await mkdir(directory);
      const archive = execFileSync(
        "git",
        ["archive", commit, "packages", "config/public-packages.json"],
        { cwd: root, maxBuffer: 128 * 1024 * 1024 },
      );
      execFileSync("tar", ["-xf", "-", "-C", directory], { input: archive });
      const { packages } = JSON.parse(
        await readFile(
          path.join(directory, "config/public-packages.json"),
          "utf8",
        ),
      );
      const reference = await inspectCatalogSurface(
        directory,
        packages,
        "source",
      );
      assertPublicApiCompatibility(reference, currentRecords);
      checked.push({ version, commit, entrypoints: reference.length });
      await rm(directory, { recursive: true });
    }
    return checked;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function inspectCatalogSurface(base, entries, mode) {
  const roots = new Map(
    entries.map((entry) => [entry.name, path.join(base, entry.directory)]),
  );
  const inspect = createPublicApiInspector(mode, roots);
  const records = [];
  for (const entry of entries.filter((entry) => entry.publish)) {
    const packageRoot = roots.get(entry.name);
    const manifest = JSON.parse(
      await readFile(path.join(packageRoot, "package.json"), "utf8"),
    );
    for (const subpath of Object.keys(
      manifest.exports ?? { ".": { types: manifest.types } },
    )) {
      records.push({
        package: entry.name,
        subpath,
        browser: entry.browserEntrypoints.includes(subpath),
        sideEffects: manifest.sideEffects,
        ...inspect(packageRoot, manifest, subpath),
      });
    }
  }
  return records;
}
