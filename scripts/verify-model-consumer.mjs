import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { assertPackedInternalDependencyRanges } from "./packed-manifest.mjs";
import { discoverWorkspacePackageManifests } from "./public-package-catalog.mjs";

const root = process.cwd();
const records = new Map(
  (await discoverWorkspacePackageManifests(root)).map((record) => [
    record.manifest.name,
    record,
  ]),
);
const required = new Set([
  "@agentplat/model",
  "@agentplat/rooms",
  "@agentplat/runtime",
  "@agentplat/model-openai-compatible",
  "@agentplat/model-anthropic",
  "@agentplat/model-gemini",
]);
for (const name of required) {
  assert.ok(records.has(name), `Unknown workspace package ${name}`);
  for (const field of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    for (const dependency of Object.keys(
      records.get(name).manifest[field] ?? {},
    )) {
      if (dependency.startsWith("@agentplat/")) required.add(dependency);
    }
  }
}

const temporary = await mkdtemp(
  path.join(os.tmpdir(), "agentplat-model-consumer-"),
);
const tarballs = path.join(temporary, "tarballs");
const consumer = path.join(temporary, "consumer");
try {
  await mkdir(tarballs);
  await mkdir(consumer);
  const dependencies = {};
  for (const name of [...required].sort()) {
    const { directory, manifest } = records.get(name);
    execFileSync("corepack", ["pnpm", "pack", "--pack-destination", tarballs], {
      cwd: path.join(root, directory),
    });
    const file = path.join(
      tarballs,
      `${name.slice(1).replace("/", "-")}-${manifest.version}.tgz`,
    );
    const packed = execFileSync(
      "tar",
      ["-xOzf", file, "package/package.json"],
      { encoding: "utf8" },
    );
    assertPackedInternalDependencyRanges(JSON.parse(packed));
    dependencies[name] = `file:${file}`;
  }
  await writeFile(
    path.join(consumer, "package.json"),
    JSON.stringify({
      name: "model-consumer",
      private: true,
      type: "module",
      dependencies,
    }),
  );
  const run = (command, args) =>
    execFileSync(command, args, { cwd: consumer, stdio: "inherit" });
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--package-lock=false",
  ]);

  const suites = ["model-cache-usage.test.mjs", "model-chrome-gemini.test.mjs"];
  for (const file of suites)
    await copyFile(path.join(root, "tests", file), path.join(consumer, file));
  await writeFile(
    path.join(consumer, "node.mts"),
    `
import type { ModelAdapter } from "@agentplat/model";
import { ChatAgentProvider } from "@agentplat/runtime";
import { OpenAICompatibleModelAdapter } from "@agentplat/model-openai-compatible";
import { AnthropicModelAdapter } from "@agentplat/model-anthropic";
import { GeminiModelAdapter } from "@agentplat/model-gemini";

const adapters: ModelAdapter[] = [
  new OpenAICompatibleModelAdapter({ baseURL: "https://model.example.test/v1", defaultModel: "sample" }),
  new AnthropicModelAdapter({ defaultModel: "sample" }),
  new GeminiModelAdapter({ defaultModel: "sample" }),
];
void adapters;
void ChatAgentProvider;
`,
  );
  await copyFile(
    path.join(root, "scripts/pack-consumers/model-chrome.mts"),
    path.join(consumer, "browser.mts"),
  );

  const tsc = path.join(root, "node_modules/typescript/bin/tsc");
  const strict = [
    "--target",
    "ES2022",
    "--strict",
    "--skipLibCheck",
    "false",
    "--noEmit",
  ];
  run(process.execPath, [
    tsc,
    ...strict,
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "node.mts",
  ]);
  run(process.execPath, ["--test", ...suites]);

  run(process.execPath, [
    tsc,
    ...strict,
    "--module",
    "ESNext",
    "--moduleResolution",
    "Bundler",
    "--lib",
    "ES2022,DOM,DOM.Iterable",
    "browser.mts",
  ]);
  await build({
    absWorkingDir: consumer,
    entryPoints: ["browser.mts"],
    bundle: true,
    platform: "browser",
    format: "esm",
    outfile: "browser.js",
  });

  if (process.env.AGENTPLAT_CHROME_BIN) {
    const html =
      '<!doctype html><body><script type="module" src="./browser.js"></script></body>';
    await writeFile(path.join(consumer, "browser.html"), html);
    const dom = execFileSync(
      process.env.AGENTPLAT_CHROME_BIN,
      [
        "--headless",
        "--disable-background-networking",
        "--no-first-run",
        "--allow-file-access-from-files",
        `--user-data-dir=${path.join(temporary, "chrome-profile")}`,
        "--virtual-time-budget=3000",
        "--dump-dom",
        pathToFileURL(path.join(consumer, "browser.html")).href,
      ],
      { encoding: "utf8", timeout: 30000 },
    );
    assert.match(dom, /<body data-result="passed">/u, dom);
    console.log("Packed browser Prompt API smoke passed in Chrome.");
  } else {
    console.log(
      "Packed browser declarations and bundle passed; Chrome runtime smoke skipped (set AGENTPLAT_CHROME_BIN).",
    );
  }
} finally {
  await rm(temporary, { recursive: true, force: true });
}
