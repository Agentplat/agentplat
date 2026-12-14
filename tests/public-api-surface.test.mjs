import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  assertPublicApiCompatibility,
  assertRuntimeExportCoverage,
  createPublicApiInspector,
  inspectPackedTypeSurface,
  inspectSourceTypeSurface,
} from "../scripts/public-api-surface.mjs";

test("packed type surface follows declaration exports and records the entry digest", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "agentplat-api-surface-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "dist"));
  await Promise.all([
    writeFile(
      path.join(root, "dist/index.d.ts"),
      [
        "export * from './nested.js';",
        "export { Hidden as PublicAlias } from './nested.js';",
        "export interface RootType { readonly value: string }",
        "export declare const rootValue: 1;",
        "",
      ].join("\n"),
    ),
    writeFile(
      path.join(root, "dist/nested.d.ts"),
      [
        "export type Hidden = string;",
        "export declare function nested(): void;",
        "",
      ].join("\n"),
    ),
  ]);
  const surface = inspectPackedTypeSurface(
    root,
    {
      name: "@agentplat/fixture",
      types: "./dist/index.d.ts",
      exports: {
        ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
      },
    },
    ".",
  );
  assert.equal(surface.declarationEntrypoint, "dist/index.d.ts");
  assert.match(surface.declarationSha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(surface.typeExports, [
    "Hidden",
    "PublicAlias",
    "RootType",
    "nested",
    "rootValue",
  ]);
});

test("source surface maps declaration exports and compatibility rejects breaking fixtures", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "agentplat-api-source-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "src"));
  await Promise.all([
    writeFile(
      path.join(root, "src/index.ts"),
      [
        "export * from './nested.js';",
        "export interface RootType { readonly value: string }",
        "",
      ].join("\n"),
    ),
    writeFile(path.join(root, "src/nested.ts"), "export const nested = 1;\n"),
  ]);
  const manifest = {
    name: "@agentplat/fixture",
    types: "./dist/index.d.ts",
    exports: {
      ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
    },
  };
  const source = inspectSourceTypeSurface(root, manifest, ".");
  assert.equal(source.sourceEntrypoint, "src/index.ts");
  assert.deepEqual(source.typeExports, ["RootType", "nested"]);

  const baseline = [
    {
      package: manifest.name,
      subpath: ".",
      browser: true,
      sideEffects: false,
      typeExports: source.typeExports,
    },
  ];
  const compatible = [
    {
      ...baseline[0],
      typeExports: [...source.typeExports, "Additive"],
    },
  ];
  assert.doesNotThrow(() => assertPublicApiCompatibility(baseline, compatible));
  assert.throws(
    () => assertPublicApiCompatibility(baseline, []),
    /removed @agentplat\/fixture/u,
  );
  assert.throws(
    () =>
      assertPublicApiCompatibility(baseline, [
        { ...compatible[0], typeExports: ["nested"] },
      ]),
    /removed @agentplat\/fixture export RootType/u,
  );
  assert.throws(
    () =>
      assertPublicApiCompatibility(baseline, [
        { ...compatible[0], browser: false },
      ]),
    /removed browser support/u,
  );
  assert.throws(
    () =>
      assertPublicApiCompatibility(baseline, [
        { ...compatible[0], sideEffects: true },
      ]),
    /introduced import side effects/u,
  );
});

test("declaration audit retains namespace, alias and default exports without re-exporting nested defaults", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "agentplat-api-names-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "dist"));
  await writeFile(
    path.join(root, "dist/index.d.ts"),
    [
      'export * from "./nested.js";',
      'export * as namespace from "./nested.js";',
      'export { Value as Alias } from "./nested.js";',
      "export default class PublicClass {}",
    ].join("\n"),
  );
  await writeFile(
    path.join(root, "dist/nested.d.ts"),
    "export default class Hidden {}\nexport interface Value {}",
  );
  const manifest = { name: "@agentplat/fixture", types: "./dist/index.d.ts" };
  assert.deepEqual(inspectPackedTypeSurface(root, manifest, ".").typeExports, [
    "Alias",
    "Value",
    "default",
    "namespace",
  ]);
  await writeFile(
    path.join(root, "dist/index.d.ts"),
    'export * from "./nested.js";',
  );
  assert.deepEqual(inspectPackedTypeSurface(root, manifest, ".").typeExports, [
    "Value",
  ]);
});

test("cross-package stars resolve subpaths, cycles and diamonds by binding identity", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "agentplat-api-graph-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const roots = new Map();
  const packages = {
    facade: {
      "index.d.ts": `
        export * from "@agentplat/left/feature";
        export * from "@agentplat/right";
        export type * from "@agentplat/types";
        export { shadowed } from "@agentplat/left/feature";
        export * as origin from "@agentplat/origin";
      `,
    },
    left: {
      "index.d.ts": "export const rootOnly: 1;",
      "feature.d.ts": `
        export * from "@agentplat/facade";
        export * from "@agentplat/origin";
        export const ambiguous: 1, shadowed: 1;
      `,
    },
    right: {
      "index.d.ts": `
        import { callable as local } from "@agentplat/origin";
        export { local as callable };
        export const ambiguous: 1, shadowed: 1;
      `,
    },
    origin: {
      "index.d.ts": `
        export declare function callable(): string;
        export type Shape = { readonly id: string };
        export default class Hidden {}
      `,
    },
    types: {
      "index.d.ts": "export declare function typeOnly(): string;",
    },
  };
  for (const [name, files] of Object.entries(packages)) {
    const packageRoot = path.join(root, name);
    const packageName = `@agentplat/${name}`;
    roots.set(packageName, packageRoot);
    await mkdir(packageRoot);
    await writeFile(
      path.join(packageRoot, "package.json"),
      JSON.stringify({
        name: packageName,
        types: "./index.d.ts",
        exports: { "./feature": { types: "./feature.d.ts" } },
      }),
    );
    for (const [file, content] of Object.entries(files)) {
      await writeFile(path.join(packageRoot, file), content);
    }
  }
  const inspect = createPublicApiInspector("packed", roots);
  const surface = inspect(
    roots.get("@agentplat/facade"),
    {
      name: "@agentplat/facade",
      types: "./index.d.ts",
    },
    ".",
  );
  assert.deepEqual(surface.typeExports, [
    "Shape",
    "callable",
    "origin",
    "shadowed",
    "typeOnly",
  ]);
  assert.deepEqual(surface.valueExports, ["callable", "origin", "shadowed"]);

  const left = inspect(
    roots.get("@agentplat/left"),
    {
      name: "@agentplat/left",
      exports: { "./feature": { types: "./feature.d.ts" } },
    },
    "./feature",
  );
  assert.ok(
    left.valueExports.includes("ambiguous"),
    "the explicit binding survives on the left",
  );
  assert.ok(
    left.valueExports.includes("origin"),
    "the cycle carries non-conflicting facade exports",
  );
});

test("compatibility rejects a re-export removed, erased or only missing in JavaScript", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "agentplat-api-values-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = path.join(root, "origin");
  await mkdir(origin);
  await writeFile(
    path.join(origin, "package.json"),
    '{"name":"@agentplat/origin","types":"./index.d.ts"}',
  );
  await writeFile(
    path.join(origin, "index.d.ts"),
    "export declare function callable(): string;",
  );
  const roots = new Map([["@agentplat/origin", origin]]);
  const manifest = { name: "@agentplat/facade", types: "./index.d.ts" };
  const inspect = async (source) => {
    await writeFile(path.join(root, "index.d.ts"), source);
    return {
      package: manifest.name,
      subpath: ".",
      ...createPublicApiInspector("packed", roots)(root, manifest, "."),
    };
  };
  const baseline = await inspect('export * from "@agentplat/origin";');
  const removed = await inspect("export {};");
  const erased = await inspect(
    'export type { callable } from "@agentplat/origin";',
  );
  const additive = await inspect(
    'export * from "@agentplat/origin"; export interface Extra {}',
  );
  assert.throws(
    () => assertPublicApiCompatibility([baseline], [removed]),
    /export callable/u,
  );
  assert.throws(
    () => assertPublicApiCompatibility([baseline], [erased]),
    /declared value export callable/u,
  );
  assert.throws(
    () => assertRuntimeExportCoverage({ ...baseline, runtimeExports: [] }),
    /runtime value export callable/u,
  );
  assert.throws(
    () =>
      assertPublicApiCompatibility(
        [baseline],
        [{ ...baseline, runtimeExports: [] }],
      ),
    /runtime value export callable/u,
  );
  assert.doesNotThrow(() =>
    assertPublicApiCompatibility([baseline], [additive]),
  );
});

test("the facade consumer checks signature compatibility even when export names are unchanged", async (t) => {
  const root = await mkdtemp(
    path.join(os.tmpdir(), "agentplat-api-signatures-"),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  const packages = {
    framework: 'export * from "@agentplat/origin";',
    origin: "export {};",
    runtime: "export interface AgentRuntime {}",
  };
  for (const [name, source] of Object.entries(packages)) {
    const directory = path.join(root, "node_modules", "@agentplat", name);
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, "package.json"),
      '{"type":"module","types":"./index.d.ts"}',
    );
    await writeFile(path.join(directory, "index.d.ts"), source);
  }
  await copyFile(
    new URL(
      "./framework-collective-public-contracts.test.mts",
      import.meta.url,
    ),
    path.join(root, "consumer.mts"),
  );
  const origin = path.join(
    root,
    "node_modules",
    "@agentplat",
    "origin",
    "index.d.ts",
  );
  const compiler = fileURLToPath(
    new URL("../node_modules/typescript/bin/tsc", import.meta.url),
  );
  const compile = async (extension) => {
    await writeFile(
      origin,
      `
      export declare function createCollective(options: {
        collectiveId: string;
        ${extension}
      }): {
        collectiveId: string;
        run: () => Promise<{ executionId: string; status: "completed" }>;
      };
    `,
    );
    const result = spawnSync(
      process.execPath,
      [
        compiler,
        "--module",
        "NodeNext",
        "--target",
        "ES2022",
        "--strict",
        "--skipLibCheck",
        "false",
        "--noEmit",
        "consumer.mts",
      ],
      { cwd: root, encoding: "utf8" },
    );
    if (result.error) throw result.error;
    return result;
  };

  const compatible = await compile("extraOption?: string;");
  assert.equal(compatible.status, 0, compatible.stdout);
  const breaking = await compile("extraOption: string;");
  assert.notEqual(breaking.status, 0);
  assert.match(breaking.stdout, /Property 'extraOption' is missing/u);
});
