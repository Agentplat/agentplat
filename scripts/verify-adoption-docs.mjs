import assert from "node:assert/strict";
import {
  loadPublicPackageCatalog,
  publishablePackages,
} from "./public-package-catalog.mjs";
import { assertReleaseLine } from "./release-line.mjs";
import { readFile, access, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const read = (relative) => readFile(path.join(root, relative), "utf8");
const manifest = JSON.parse(await read("package.json"));
const example = JSON.parse(await read("examples/rooms-api/package.json"));
const guides = (await readdir(path.join(root, "docs/getting-started")))
  .filter((f) => f.endsWith(".md"))
  .map((f) => `docs/getting-started/${f}`);
const documents = [
  "README.md",
  "AI.md",
  "docs/ai/context.md",
  "docs/when-to-use-agentplat.md",
  "docs/evidence-for-adopters.md",
  "docs/discoverability/README.md",
  "docs/discoverability/measurement.md",
  "docs/discoverability/customer-case-template.md",
  "docs/discoverability/validation.md",
  "CONTRIBUTING.md",
  "docs/component-maturity.md",
  "docs/production.md",
  "docs/release-channels.md",
  "docs/stability.md",
  "docs/releases/1.1.0-preparation.md",
  "docs/capability-catalog.md",
  "examples/rooms-api/README.md",
  "docs/agent-governance/README.md",
  "docs/agent-governance/adoption.md",
  "docs/agent-governance/evidence.md",
  "docs/agent-governance/configuration.md",
  "docs/agent-governance/inceptions.md",
  "docs/agent-governance/signals.md",
  "docs/agent-governance/execution.md",
  "docs/agent-governance/missions.md",
  "docs/agent-governance/continuity.md",
  "docs/agent-governance/implementation-plan.md",
  "examples/agent-purpose-support/README.md",
  ...guides,
];
const packageCatalog = await loadPublicPackageCatalog(root);
await assertReleaseLine({
  root,
  catalog: packageCatalog,
  rootManifest: manifest,
});
const publicPackages = publishablePackages(packageCatalog);
const releaseChannels = await read("docs/release-channels.md");
const cohort = `This source tree coordinates **${manifest.version}** across **${publicPackages.length} publishable packages**.`;
assert.deepEqual(
  releaseChannels
    .split("\n")
    .filter((line) => line.startsWith("This source tree coordinates ")),
  [cohort],
  `docs/release-channels.md: expected source cohort statement: ${cohort}`,
);

const packageReadmes = publicPackages.map((entry) => ({
  document: `${entry.directory}/README.md`,
  name: entry.name,
}));
for (const { document, name } of [
  ...packageReadmes,
  {
    document: "docs/getting-started/first-execution.md",
    name: "@agentplat/framework",
  },
]) {
  const content = await read(document);
  const command = `npm install --save-exact ${name}@latest`;
  assert.ok(
    content
      .split("\n")
      .some((line) => line === command || line.startsWith(`${command} `)),
    `${document}: expected ${command}`,
  );
  assert.doesNotMatch(
    content,
    /@agentplat\/[\w-]+@next\b/,
    `${document}: stable installation instructions must use latest`,
  );
}
console.log(
  `Verified stable installation instructions for ${packageReadmes.length} public packages and first execution.`,
);

for (const document of documents) {
  const content = await read(document);
  for (const match of content.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1].split("#")[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    await access(
      path.resolve(root, path.dirname(document), decodeURIComponent(target)),
    );
  }
  if (
    document === "docs/capability-catalog.md" ||
    document === "examples/rooms-api/README.md"
  )
    continue;
  for (const [, prefix, name] of content.matchAll(
    /(?:corepack )?pnpm (?:--dir (examples\/rooms-api) )?(?:run )?([\w]+:[\w:-]+)/g,
  )) {
    assert.ok(
      (prefix ? example : manifest).scripts[name],
      `${document}: unknown command ${name}`,
    );
  }
}
const readme = await read("README.md");
assert.ok(
  readme.trimEnd().split("\n").length <= 200,
  "README must stay within 200 lines",
);
const firstExecution = readme
  .split("\n")
  .findIndex((line) => line.includes("run example:quick"));
assert.ok(
  firstExecution >= 0 && firstExecution < 80,
  "First execution must exist within the first 80 lines",
);
const catalog = await read("docs/capability-catalog.md");
for (const [, heading] of catalog.matchAll(/^#{2,3} (.+)$/gm)) {
  const anchor = heading
    .toLowerCase()
    .replace(/[^\w\- ]/g, "")
    .replaceAll(" ", "-");
  assert.ok(
    readme.includes(`<a id="${anchor}"></a>`),
    `Missing historical README destination: ${anchor}`,
  );
}
const exportsToCheck = {
  framework: ["AgentPlat"],
  rooms: ["RoomService", "AgentRoomCoordinationRuntime"],
  "rooms-api": ["createRoomsApp"],
  "rooms-postgres": ["PostgresRoomRepository"],
  runtime: ["DefaultAgentRuntime", "ChatAgentProvider"],
  "runtime-mock": ["MockAgentProvider"],
  "model-openai-compatible": ["chatModel"],
};
for (const [directory, names] of Object.entries(exportsToCheck)) {
  const pkg = JSON.parse(await read(`packages/${directory}/package.json`));
  assert.ok(pkg.exports["."], `${pkg.name}: missing public root`);
  const imported = await import(pkg.name);
  for (const name of names)
    assert.ok(name in imported, `${pkg.name}: missing ${name}`);
}
console.log(
  `Adoption structure verified: ${documents.length} documents and public runtime exports. This is not a maturity certification.`,
);
