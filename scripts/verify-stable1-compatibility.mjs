import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  symlink,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  compareStable1ReleaseSurfaces,
  inspectCatalogSurface,
  stable1Releases,
} from "./stable1-release-history.mjs";

const root = process.cwd();
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" });
const temp = await mkdtemp(path.join(tmpdir(), "agentplat-stable1-compat-"));
try {
  const current = JSON.parse(
    await readFile(path.join(root, "config/public-packages.json"), "utf8"),
  );
  const currentRecords = await inspectCatalogSurface(
    root,
    current.packages,
    "packed",
  );
  const checkedSurfaces = await compareStable1ReleaseSurfaces(
    root,
    currentRecords,
  );
  const contracts = [];
  const seen = new Set();
  const facadeContract = "framework-collective-public-contracts.test.mts";
  await mkdir(path.join(temp, "current"));
  await writeFile(
    path.join(temp, "current", facadeContract),
    await readFile(path.join(root, "tests", facadeContract), "utf8"),
  );
  for (const [version, commit] of stable1Releases) {
    const directory = path.join("contracts", version);
    await mkdir(path.join(temp, directory), { recursive: true });
    for (const entry of git("ls-tree", "-r", "-z", commit, "--", "tests").split(
      "\0",
    )) {
      const [metadata, filename] = entry.split("\t");
      if (!filename?.endsWith(".test.mts")) continue;
      const blob = metadata.split(" ")[2];
      if (seen.has(blob)) continue;
      seen.add(blob);
      const source = git("cat-file", "blob", blob);
      assert.doesNotMatch(
        source,
        /(?:from\s*|import\s*(?:\(\s*)?)["']\.{1,2}\//u,
        `Non-public fixture: ${version}/${filename}`,
      );
      const target = path.join(directory, filename.slice("tests/".length));
      await mkdir(path.dirname(path.join(temp, target)), { recursive: true });
      await writeFile(path.join(temp, target), source);
      contracts.push(target);
    }
  }
  assert.ok(contracts.length > 0, "No stable public type contracts found");
  await symlink(
    path.join(root, "node_modules"),
    path.join(temp, "node_modules"),
    "dir",
  );
  await writeFile(
    path.join(temp, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        esModuleInterop: true,
      },
      files: [...contracts, path.join("current", facadeContract)],
    }),
  );
  execFileSync(
    process.execPath,
    [
      path.join(root, "node_modules/typescript/bin/tsc"),
      "--project",
      path.join(temp, "tsconfig.json"),
    ],
    { cwd: root, stdio: "inherit" },
  );
  console.log(
    JSON.stringify({
      status: "passed",
      checkedSurfaces,
      releaseSources: stable1Releases.length,
      currentEntrypoints: currentRecords.length,
      unchangedTypeContracts: contracts.length,
      facadeTypeContracts: 1,
      evidenceBoundary:
        "Declared export and value, browser and import-side-effect preservation and unchanged public type fixtures; not exhaustive behavioral or production validation.",
    }),
  );
} finally {
  await rm(temp, { recursive: true, force: true });
}
