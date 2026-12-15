import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  discoverWorkspacePackageManifests,
  loadPublicPackageCatalog,
} from "./public-package-catalog.mjs";

export const TRUST_PACKAGE_NAME = "@agentplat/trust";

export const A2A_PACKAGE_NAMES = Object.freeze([
  "@agentplat/a2a",
  "@agentplat/agent-registry",
  "@agentplat/agent-registry-postgres",

]);

export const RELEASE_LINES = Object.freeze([
  Object.freeze({
    catalogPackageCount: 29,
    id: "alpha3",
    releaseVersion: "0.3.0-alpha.3",
    trustPackageCount: 0,
  }),
  Object.freeze({
    catalogPackageCount: 30,
    id: "alpha4",
    releaseVersion: "0.3.0-alpha.4",
    trustPackageCount: 1,
  }),
  Object.freeze({
    catalogPackageCount: 33,
    id: "alpha5",
    releaseVersion: "0.3.0-alpha.5",
    trustPackageCount: 1,
  }),
  Object.freeze({
    catalogPackageCount: 34,
    id: "beta1",
    releaseVersion: "0.3.0-beta.1",
    trustPackageCount: 1,
  }),
  Object.freeze({
    catalogPackageCount: 36,
    id: "beta2",
    releaseVersion: "0.3.0-beta.2",
    trustPackageCount: 1,
  }),
  Object.freeze({
    catalogPackageCount: 56,
    id: "beta5",
    releaseVersion: "0.3.0-beta.5",
    trustPackageCount: 1,
  }),
  Object.freeze({
    catalogPackageCount: 62,
    id: "beta6",
    releaseVersion: "0.3.0-beta.6",
    trustPackageCount: 1,
  }),
  Object.freeze({
    catalogPackageCount: 62,
    id: "beta7",
    releaseVersion: "0.3.0-beta.7",
    trustPackageCount: 1,
  }),
  Object.freeze({
    catalogPackageCount: 65,
    id: "beta7-a2a",
    releaseVersion: "0.3.0-beta.7",
    trustPackageCount: 1,
    requiredPackageNames: A2A_PACKAGE_NAMES,
  }),
  Object.freeze({
    catalogPackageCount: 65,
    id: "beta8",
    releaseVersion: "0.3.0-beta.8",
    trustPackageCount: 1,
    requiredPackageNames: A2A_PACKAGE_NAMES,
  }),
  Object.freeze({
    catalogPackageCount: 65,
    id: "beta9",
    releaseVersion: "0.3.0-beta.9",
    trustPackageCount: 1,
    requiredPackageNames: A2A_PACKAGE_NAMES,
  }),
  Object.freeze({
    catalogPackageCount: 65,
    id: "beta10",
    releaseVersion: "0.3.0-beta.10",
    trustPackageCount: 1,
    requiredPackageNames: A2A_PACKAGE_NAMES,
  }),
  Object.freeze({
    catalogPackageCount: 65,
    id: "stable1",
    releaseVersion: "1.0.0",
    trustPackageCount: 1,
    requiredPackageNames: A2A_PACKAGE_NAMES,
  }),
  Object.freeze({
    catalogPackageCount: 66,
    id: "stable1-1",
    releaseVersion: "1.1.0",
    trustPackageCount: 1,
    requiredPackageNames: [...A2A_PACKAGE_NAMES, "@agentplat/assessor-typesafe"],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 66,
    id: "stable1-2",
    releaseVersion: "1.2.0",
    trustPackageCount: 1,
    requiredPackageNames: [...A2A_PACKAGE_NAMES, "@agentplat/assessor-typesafe"],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 68,
    id: "stable1-3",
    releaseVersion: "1.3.0",
    trustPackageCount: 1,
    requiredPackageNames: [...A2A_PACKAGE_NAMES, "@agentplat/assessor-typesafe", "@agentplat/runner", "@agentplat/runner-hub"],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 68,
    id: "stable1-4",
    releaseVersion: "1.4.0",
    trustPackageCount: 1,
    requiredPackageNames: [...A2A_PACKAGE_NAMES, "@agentplat/assessor-typesafe", "@agentplat/runner", "@agentplat/runner-hub"],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 70,
    id: "stable1-4-artifacts",
    releaseVersion: "1.4.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 66,
    id: "stable1-jev-source",
    releaseVersion: "1.0.0",
    trustPackageCount: 1,
    requiredPackageNames: [...A2A_PACKAGE_NAMES, "@agentplat/assessor-typesafe"],
    sourceOnlyPackageNames: ["@agentplat/assessor-typesafe"],
  }),
  Object.freeze({
    catalogPackageCount: 70,
    id: "stable1-5",
    releaseVersion: "1.5.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 70,
    id: "stable1-5-1",
    releaseVersion: "1.5.1",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 70,
    id: "stable1-6",
    releaseVersion: "1.6.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 70,
    id: "stable1-7",
    releaseVersion: "1.7.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 70,
    id: "stable1-8",
    releaseVersion: "1.8.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 71,
    id: "stable1-9",
    releaseVersion: "1.9.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
      "@agentplat/model-bedrock",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 71,
    id: "stable1-10",
    releaseVersion: "1.10.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
      "@agentplat/model-bedrock",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 71,
    id: "stable1-11",
    releaseVersion: "1.11.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
      "@agentplat/model-bedrock",
    ],
    allPackagesPublishable: true,
  }),
  Object.freeze({
    catalogPackageCount: 71,
    id: "stable1-12",
    releaseVersion: "1.12.0",
    trustPackageCount: 1,
    requiredPackageNames: [
      ...A2A_PACKAGE_NAMES,
      "@agentplat/assessor-typesafe",
      "@agentplat/artifacts",
      "@agentplat/artifacts-postgres",
      "@agentplat/runner",
      "@agentplat/runner-hub",
      "@agentplat/model-bedrock",
    ],
    allPackagesPublishable: true,
  }),
]);

/**
 * Verify the only publishable coordinated release cohorts.
 *
 * Each additive release cohort is atomic: the catalog, root and every
 * workspace manifest must move together before pack or registry operations.
 */
export async function assertReleaseLine({
  root = process.cwd(),
  catalog = undefined,
  rootManifest = undefined,
} = {}) {
  const resolvedCatalog = catalog ?? (await loadPublicPackageCatalog(root));
  const trustPackageCount = resolvedCatalog.packages.filter(
    (entry) => entry.name === TRUST_PACKAGE_NAME,
  ).length;
  const resolvedRootManifest =
    rootManifest ??
    JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const matchingLines = RELEASE_LINES.filter(
    (candidate) =>
      candidate.catalogPackageCount === resolvedCatalog.packages.length &&
      candidate.trustPackageCount === trustPackageCount &&
      (!candidate.requiredPackageNames ||
        candidate.requiredPackageNames.every(
          (name) =>
            resolvedCatalog.packages.filter((entry) => entry.name === name)
                .length === 1,
        )) &&
      (!candidate.allPackagesPublishable || resolvedCatalog.packages.every(entry => entry.publish && entry.packSmoke)) &&
      (!candidate.sourceOnlyPackageNames ||
        candidate.sourceOnlyPackageNames.every((name) => {
          const entries = resolvedCatalog.packages.filter((entry) => entry.name === name);
          return entries.length === 1 && !entries[0].publish && !entries[0].packSmoke;
        })),
  );

  const line =
    matchingLines.find(
      (candidate) => candidate.releaseVersion === resolvedRootManifest.version,
    ) ?? matchingLines[0];
  assert.ok(
    line,
    `Release line requires an explicitly supported package cohort: 29 Alpha 3 packages without ${TRUST_PACKAGE_NAME}, 30 Alpha 4, 33 Alpha 5, 34 Beta 1, 36 Beta 2, 56 Beta 5, 62 Beta 6/Beta 7, 65 Beta 7/Beta 8/stable 1.0.0 packages, the 66-manifest stable 1.0.0 source cohort with @agentplat/assessor-typesafe unpublished, the 66-package stable 1.1.0/1.2.0 cohorts including optional Jev, the 68-package stable 1.3.0/1.4.0 cohorts including Edge Runner Hub and persistent memory, or the 70-package stable 1.4.0/1.5.0 cohorts including Room Planner, memory, artifacts and incremental follow-up`,
  );

  assert.equal(
    resolvedRootManifest.version,
    line.releaseVersion,
    `Release line ${line.id} requires root version ${line.releaseVersion}`,
  );

  const manifests = await discoverWorkspacePackageManifests(root);
  assert.equal(
    manifests.length,
    line.catalogPackageCount,
    `Release line ${line.id} requires exactly ${line.catalogPackageCount} workspace manifests`,
  );
  assert.deepEqual(
    manifests.map((record) => record.directory),
    resolvedCatalog.packages.map((entry) => entry.directory),
    `Release line ${line.id} requires workspace manifests to match the catalog in ASCII order`,
  );
  for (const { manifest } of manifests) {
    assert.equal(
      manifest.version,
      line.releaseVersion,
      `${manifest.name} must use ${line.releaseVersion} on release line ${line.id}`,
    );
  }

  return true;
}
