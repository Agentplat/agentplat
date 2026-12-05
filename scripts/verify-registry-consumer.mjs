import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import semver from "semver";
import {
  discoverWorkspacePackageManifests,
  loadPublicPackageCatalog,
} from "./public-package-catalog.mjs";
import { assertReleaseLine } from "./release-line.mjs";

export const REGISTRY_MESH_PACKAGES = Object.freeze([
  "@agentplat/mesh",
  "@agentplat/mesh-conformance",
  "@agentplat/mesh-crypto",
  "@agentplat/mesh-protocol",
  "@agentplat/mesh-sim",
  "@agentplat/mesh-sim-local",
  "@agentplat/mesh-sim-postgres",
]);
export const REGISTRY_INFERENCE_CONTROL_PACKAGE =
  "@agentplat/inference-control";
export const REGISTRY_COLLECTIVE_PLANNING_PACKAGE =
  "@agentplat/collective-planning";
export const REGISTRY_COLLECTIVE_RUNTIME_PACKAGE =
  "@agentplat/collective-runtime";
export const REGISTRY_COLLECTIVE_QUORUM_PACKAGES = Object.freeze([
  "@agentplat/collective-membership",
  "@agentplat/collective-membership-postgres",
  "@agentplat/collective-quorum",
  "@agentplat/collective-quorum-postgres",
]);
export const REGISTRY_COLLECTIVE_SYNC_PACKAGES = Object.freeze([
  "@agentplat/collective-sync",
  "@agentplat/collective-sync-postgres",
]);
export const REGISTRY_PLANNING_ARTIFACT_PACKAGES = Object.freeze([
  "@agentplat/planning-artifacts",
  "@agentplat/planning-artifacts-postgres",
]);
export const REGISTRY_ARTIFACT_PACKAGES = Object.freeze([
  "@agentplat/artifacts",
  "@agentplat/artifacts-postgres",
]);
export const REGISTRY_TRUST_PACKAGE = "@agentplat/trust";
export const REGISTRY_ALPHA5_PACKAGES = Object.freeze([
  "@agentplat/mesh-http",
  "@agentplat/mesh-postgres",
  "@agentplat/rooms-mesh",
]);
export const REGISTRY_PACKAGES = Object.freeze([
  "@agentplat/a2a",
  "@agentplat/agent-registry",
  "@agentplat/agent-registry-postgres",
  "@agentplat/artifacts",
  "@agentplat/artifacts-postgres",
  "@agentplat/assessor-typesafe",
  "@agentplat/audit",
  "@agentplat/audit-postgres",
  "@agentplat/auth",
  "@agentplat/autonomy",
  "@agentplat/autonomy-postgres",
  "@agentplat/collective-control",
  "@agentplat/collective-control-postgres",
  "@agentplat/collective-host",
  "@agentplat/collective-host-postgres",
  "@agentplat/collective-membership",
  "@agentplat/collective-membership-postgres",
  "@agentplat/collective-planning",
  "@agentplat/collective-quorum",
  "@agentplat/collective-quorum-postgres",
  "@agentplat/collective-runtime",
  "@agentplat/collective-sync",
  "@agentplat/collective-sync-postgres",
  "@agentplat/core",
  "@agentplat/events",
  "@agentplat/framework",
  "@agentplat/inference-control",
  "@agentplat/interop",
  "@agentplat/interop-postgres",
  "@agentplat/mcp",
  "@agentplat/mcp-docs",
  "@agentplat/mcp-runtime",
  "@agentplat/memory",
  "@agentplat/mesh",
  "@agentplat/mesh-conformance",
  "@agentplat/mesh-crypto",
  "@agentplat/mesh-http",
  "@agentplat/mesh-postgres",
  "@agentplat/mesh-protocol",
  "@agentplat/mesh-sim",
  "@agentplat/mesh-sim-local",
  "@agentplat/mesh-sim-postgres",
  "@agentplat/model",
  "@agentplat/model-anthropic",
  "@agentplat/model-bedrock",
  "@agentplat/model-gemini",
  "@agentplat/model-openai-compatible",
  "@agentplat/planning-artifacts",
  "@agentplat/planning-artifacts-postgres",
  "@agentplat/postgres",
  "@agentplat/provider-openai",
  "@agentplat/rooms",
  "@agentplat/rooms-api",
  "@agentplat/rooms-mesh",
  "@agentplat/rooms-postgres",
  "@agentplat/rooms-temporal",
  "@agentplat/runner",
  "@agentplat/runner-hub",
  "@agentplat/runtime",
  "@agentplat/runtime-mock",
  "@agentplat/sessions",
  "@agentplat/sessions-redis",
  "@agentplat/streaming",
  "@agentplat/tools",
  "@agentplat/trust",
  "@agentplat/work-management-asana",
  "@agentplat/workflows",
  "@agentplat/workflows-conformance",
  "@agentplat/workflows-postgres",
  "@agentplat/workflows-rooms",
  "@agentplat/workflows-temporal",
]);

export const REGISTRY_CONSUMER_SCRIPTS = Object.freeze([
  Object.freeze({
    source: "scripts/pack-consumers/mesh-three-peer.mjs",
    destination: "verify-mesh.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/mesh-allocation-recovery.mjs",
    destination: "verify-allocation-recovery.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/inference-control-alpha3.mjs",
    destination: "verify-inference-control.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/trust-foundation.mjs",
    destination: "verify-trust.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/mesh-adapters-alpha5.mjs",
    destination: "verify-mesh-adapters.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/mesh-mixed-version.mjs",
    destination: "verify-mixed-version.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/mesh-conformance.mjs",
    destination: "verify-conformance.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/collective-control-beta2.mjs",
    destination: "verify-collective-control.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/collective-planning.mjs",
    destination: "verify-collective-planning.mjs",
  }),
  Object.freeze({
    source: "scripts/pack-consumers/collective-quorum-crypto.mjs",
    destination: "verify-collective-quorum-crypto.mjs",
  }),
]);
export const REGISTRY_POSTGRES_CONSUMER_SCRIPT = Object.freeze({
  source: "scripts/pack-consumers/collective-control-postgres-beta2.mjs",
  destination: "verify-collective-control-postgres.mjs",
});

const RUNTIME_ENVIRONMENT_KEYS = new Set([
  "COMSPEC",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "PATH",
  "PATHEXT",
  "DATABASE_URL",
  "PGDATABASE",
  "PGHOST",
  "PGPASSWORD",
  "PGPORT",
  "PGSSLMODE",
  "PGUSER",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "WINDIR",
]);
const INSTALL_ENVIRONMENT_KEYS = new Set([
  ...RUNTIME_ENVIRONMENT_KEYS,
  "ALL_PROXY",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "NO_PROXY",
  "SSL_CERT_FILE",
]);

export function registryConsumerManifest(version) {
  assert.ok(semver.valid(version), "Registry consumer version must be SemVer");
  return Object.freeze({
    name: "agentplat-registry-release-consumer",
    version: "1.0.0",
    private: true,
    type: "module",
    packageManager:
      "pnpm@11.25.0+sha512.5cde925b4f075f725eb71fbae18a42ffe784524789f19b61c731cb8721ec28aaee160e01a8d5af4fedb2a42cdbf300efe23db356b0d4a17b4d63e11f8ab7c956",
    dependencies: Object.freeze(
      Object.fromEntries(
        REGISTRY_PACKAGES.map((packageName) => [packageName, version]),
      ),
    ),
    devDependencies: Object.freeze({
      "@types/node": "^20.10.0",
      pg: "^8.13.1",
      typescript: "^5.3.0",
    }),
  });
}

export function registryConsumerEnvironments(environment, userConfigPath) {
  assert.ok(
    path.isAbsolute(userConfigPath),
    "Registry consumer npm configuration path must be absolute",
  );

  const execution = Object.freeze(
    selectEnvironment(environment, RUNTIME_ENVIRONMENT_KEYS),
  );
  const install = Object.freeze({
    ...selectEnvironment(environment, INSTALL_ENVIRONMENT_KEYS),
    NPM_CONFIG_USERCONFIG: userConfigPath,
  });

  return Object.freeze({ execution, install });
}

export async function verifyRegistryConsumer({
  environment = process.env,
  packageManager = process.env.AGENTPLAT_REGISTRY_CONSUMER_PM ?? "pnpm",
  profile = process.env.AGENTPLAT_REGISTRY_CONSUMER_PROFILE ?? "portable",
  root = process.cwd(),
} = {}) {
  if (packageManager !== "pnpm" && packageManager !== "npm") {
    throw new TypeError("Registry consumer package manager is invalid");
  }
  if (profile !== "portable" && profile !== "postgres") {
    throw new TypeError("Registry consumer profile is invalid");
  }
  const rootManifest = JSON.parse(
    await readFile(path.join(root, "package.json"), "utf8"),
  );
  const catalog = await loadPublicPackageCatalog(root);
  await assertReleaseLine({ root, rootManifest, catalog });
  const catalogNames = catalog.packages.map((entry) => entry.name);
  assert.deepEqual(catalogNames, REGISTRY_PACKAGES);
  const manifests = new Map(
    (await discoverWorkspacePackageManifests(root)).map((record) => [
      record.manifest.name,
      record.manifest,
    ]),
  );
  const importSpecifiers = catalogNames.flatMap((packageName) =>
    declaredImportSpecifiers(manifests.get(packageName)),
  );
  const manifest = registryConsumerManifest(rootManifest.version);
  const temporaryRoot = await mkdtemp(
    path.join(os.tmpdir(), "agentplat-registry-consumer-"),
  );
  const npmConfigurationPath = path.join(temporaryRoot, ".npmrc");
  const cleanEnvironments = registryConsumerEnvironments(
    environment,
    npmConfigurationPath,
  );

  try {
    await Promise.all([
      writeFile(
        path.join(temporaryRoot, "package.json"),
        `${JSON.stringify(manifest, null, 2)}\n`,
      ),
      writeFile(
        npmConfigurationPath,
        [
          "registry=https://registry.npmjs.org/",
          "@agentplat:registry=https://registry.npmjs.org/",
          ...(packageManager === "pnpm"
            ? [
                "node-linker=isolated",
                "hoist=false",
                "strict-peer-dependencies=true",
              ]
            : []),
          "",
        ].join("\n"),
      ),
      writeFile(
        path.join(temporaryRoot, "verify-imports.mjs"),
        importVerificationSource(importSpecifiers),
      ),
      writeFile(
        path.join(temporaryRoot, "tsconfig.json"),
        `${JSON.stringify(
          {
            compilerOptions: {
              target: "ES2022",
              module: "NodeNext",
              moduleResolution: "NodeNext",
              strict: true,
              noEmit: true,
              skipLibCheck: false,
              types: ["node"],
              lib: ["ES2022", "DOM"],
            },
            include: [
              "verify-types.ts",
              "verify-inference-control-types.ts",
              "verify-mesh-adapters-types.ts",
              "verify-collective-control-types.ts",
              "verify-collective-planning-types.ts",
            ],
          },
          null,
          2,
        )}\n`,
      ),
      copyFile(
        path.join(root, "scripts/pack-consumers/mesh-types.ts"),
        path.join(temporaryRoot, "verify-types.ts"),
      ),
      copyFile(
        path.join(root, "scripts/pack-consumers/inference-control-types.ts"),
        path.join(temporaryRoot, "verify-inference-control-types.ts"),
      ),
      copyFile(
        path.join(root, "scripts/pack-consumers/mesh-adapters-alpha5-types.ts"),
        path.join(temporaryRoot, "verify-mesh-adapters-types.ts"),
      ),
      copyFile(
        path.join(
          root,
          "scripts/pack-consumers/collective-control-beta2-types.ts",
        ),
        path.join(temporaryRoot, "verify-collective-control-types.ts"),
      ),
      copyFile(
        path.join(root, "scripts/pack-consumers/collective-planning-types.ts"),
        path.join(temporaryRoot, "verify-collective-planning-types.ts"),
      ),
      ...REGISTRY_CONSUMER_SCRIPTS.map(({ source, destination }) =>
        copyFile(
          path.join(root, source),
          path.join(temporaryRoot, destination),
        ),
      ),
      copyFile(
        path.join(root, REGISTRY_POSTGRES_CONSUMER_SCRIPT.source),
        path.join(temporaryRoot, REGISTRY_POSTGRES_CONSUMER_SCRIPT.destination),
      ),
      mkdir(path.join(temporaryRoot, "store"), { recursive: true }),
    ]);

    if (packageManager === "pnpm") {
      execFileSync(
        "corepack",
        [
          "pnpm",
          "install",
          "--ignore-scripts",
          "--no-frozen-lockfile",
          "--registry=https://registry.npmjs.org/",
          "--store-dir",
          path.join(temporaryRoot, "store"),
        ],
        {
          cwd: temporaryRoot,
          env: cleanEnvironments.install,
          stdio: "inherit",
        },
      );
      execFileSync(
        process.execPath,
        [
          path.join(temporaryRoot, "node_modules/typescript/bin/tsc"),
          "--project",
          "tsconfig.json",
        ],
        {
          cwd: temporaryRoot,
          env: cleanEnvironments.execution,
          stdio: "inherit",
        },
      );
    } else {
      execFileSync(
        "npm",
        [
          "install",
          "--ignore-scripts",
          "--no-audit",
          "--no-fund",
          "--package-lock=false",
          "--cache",
          path.join(temporaryRoot, "npm-cache"),
        ],
        {
          cwd: temporaryRoot,
          env: cleanEnvironments.install,
          stdio: "inherit",
        },
      );
    }
    execFileSync(process.execPath, ["verify-imports.mjs"], {
      cwd: temporaryRoot,
      env: cleanEnvironments.execution,
      stdio: "inherit",
    });
    if (profile === "portable") {
      for (const script of [
        "verify-mesh.mjs",
        "verify-allocation-recovery.mjs",
        "verify-inference-control.mjs",
        "verify-trust.mjs",
        "verify-mesh-adapters.mjs",
        "verify-mixed-version.mjs",
        "verify-conformance.mjs",
        "verify-collective-control.mjs",
        "verify-collective-planning.mjs",
        "verify-collective-quorum-crypto.mjs",
      ]) {
        execFileSync(process.execPath, [script], {
          cwd: temporaryRoot,
          env: cleanEnvironments.execution,
          stdio: "inherit",
        });
      }
    } else {
      execFileSync(
        process.execPath,
        [REGISTRY_POSTGRES_CONSUMER_SCRIPT.destination],
        {
          cwd: temporaryRoot,
          env: cleanEnvironments.execution,
          stdio: "inherit",
        },
      );
    }

    console.log(
      `Verified ${REGISTRY_PACKAGES.length} exact registry packages and ${importSpecifiers.length} export subpaths at ${rootManifest.version} from an independent clean ${packageManager} ${profile} consumer.`,
    );
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

function declaredImportSpecifiers(manifest) {
  assert.ok(
    manifest?.exports,
    `${manifest?.name ?? "Package"} must declare exports`,
  );
  if (
    typeof manifest.exports === "string" ||
    Array.isArray(manifest.exports) ||
    !Object.keys(manifest.exports).some((key) => key.startsWith("."))
  ) {
    return [manifest.name];
  }
  return Object.keys(manifest.exports).map((subpath) =>
    subpath === "." ? manifest.name : `${manifest.name}/${subpath.slice(2)}`,
  );
}

function importVerificationSource(specifiers) {
  return [
    `const specifiers = ${JSON.stringify(specifiers, null, 2)};`,
    "for (const specifier of specifiers) await import(specifier);",
    "console.log(JSON.stringify({ status: 'passed', imported: specifiers.length }));",
    "",
  ].join("\n");
}

function selectEnvironment(environment, allowedKeys) {
  return Object.fromEntries(
    Object.entries(environment).filter(
      ([key, value]) =>
        typeof value === "string" && allowedKeys.has(key.toUpperCase()),
    ),
  );
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  try {
    await verifyRegistryConsumer();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
