import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  assertReleaseLine,
  RELEASE_LINES,
  TRUST_PACKAGE_NAME,
} from "../scripts/release-line.mjs";

const [ALPHA_3, ALPHA_4, ALPHA_5, BETA_1, BETA_2, BETA_5, BETA_6, BETA_7] =
  RELEASE_LINES;

test("release-line guard accepts the historical 29-package Alpha 3 cohort before Trust is cataloged", async (t) => {
  const root = await createReleaseLineFixture({ line: ALPHA_3 });
  t.after(() => rm(root, { force: true, recursive: true }));

  assert.equal(await assertReleaseLine({ root }), true);
});

test("release-line guard accepts the coordinated 30-package Alpha 4 cohort with Trust exactly once", async (t) => {
  const root = await createReleaseLineFixture({ line: ALPHA_4 });
  t.after(() => rm(root, { force: true, recursive: true }));

  assert.equal(await assertReleaseLine({ root }), true);
});

test("release-line guard accepts the coordinated 33-package Alpha 5 cohort", async (t) => {
  const root = await createReleaseLineFixture({ line: ALPHA_5 });
  t.after(() => rm(root, { force: true, recursive: true }));

  assert.equal(await assertReleaseLine({ root }), true);
});

test("release-line guard accepts the coordinated 34-package Beta 1 cohort", async (t) => {
  const root = await createReleaseLineFixture({ line: BETA_1 });
  t.after(() => rm(root, { force: true, recursive: true }));

  assert.equal(await assertReleaseLine({ root }), true);
});

test("release-line guard accepts the coordinated 36-package Beta 2 cohort", async (t) => {
  const root = await createReleaseLineFixture({ line: BETA_2 });
  t.after(() => rm(root, { force: true, recursive: true }));

  assert.equal(await assertReleaseLine({ root }), true);
});

test("release-line guard accepts the coordinated 56-package Beta 5 cohort", async (t) => {
  const root = await createReleaseLineFixture({ line: BETA_5 });
  t.after(() => rm(root, { force: true, recursive: true }));

  assert.equal(await assertReleaseLine({ root }), true);
});

test("release-line guard accepts the coordinated 62-package Beta 6 cohort", async (t) => {
  const root = await createReleaseLineFixture({ line: BETA_6 });
  t.after(() => rm(root, { force: true, recursive: true }));

  assert.equal(await assertReleaseLine({ root }), true);
});

test("release-line guard rejects Beta 2 versions in a 56-package cohort", async (t) => {
  const root = await createReleaseLineFixture({
    line: BETA_5,
    version: BETA_2.releaseVersion,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /release line beta5 requires root version 0\.3\.0-beta\.5/i,
  );
});

test("release-line guard rejects a 56-package Beta 2 cohort", async (t) => {
  const root = await createReleaseLineFixture({
    line: BETA_2,
    packageCount: 52,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /Release line requires an explicitly supported package cohort:.*56 Beta 5/i,
  );
});

test("release-line guard rejects Alpha 4 versions in a 29-package cohort", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_3,
    version: ALPHA_4.releaseVersion,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /release line alpha3 requires root version 0\.3\.0-alpha\.3/i,
  );
});

test("release-line guard rejects a 31-package Alpha 4 cohort", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_4,
    packageCount: 31,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /requires an explicitly supported package cohort: 29 Alpha 3 packages/i,
  );
});

test("release-line guard rejects a 30-package Alpha 3 cohort", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_3,
    packageCount: 30,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /requires an explicitly supported package cohort: 29 Alpha 3 packages/i,
  );
});

test("release-line guard rejects a mixed manifest version before release operations", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_4,
    packageVersion: ALPHA_3.releaseVersion,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /must use 0\.3\.0-alpha\.4 on release line alpha4/i,
  );
});

test("release-line guard rejects a root-version mismatch", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_4,
    version: ALPHA_3.releaseVersion,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /release line alpha4 requires root version 0\.3\.0-alpha\.4/i,
  );
});

test("release-line guard rejects a catalog/workspace mismatch", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_4,
    manifestDirectoryOffset: 1,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /workspace manifests to match the catalog in ASCII order/i,
  );
});

test("release-line guard rejects Alpha 3 when Trust appears in the catalog", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_3,
    includeTrust: true,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /requires an explicitly supported package cohort: 29 Alpha 3 packages/i,
  );
});

test("release-line guard rejects Alpha 4 when Trust is absent", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_4,
    includeTrust: false,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(
    () => assertReleaseLine({ root }),
    /requires an explicitly supported package cohort: 29 Alpha 3 packages/i,
  );
});

test("release-line guard rejects duplicate Trust catalog entries", async (t) => {
  const root = await createReleaseLineFixture({
    line: ALPHA_4,
    duplicateTrust: true,
  });
  t.after(() => rm(root, { force: true, recursive: true }));

  await assert.rejects(() => assertReleaseLine({ root }));
});

test("Beta 8 requires all 65 packages, the A2A group, and exact versions", async (t) => {
  const line = RELEASE_LINES.find((line) => line.id === "beta8");
  const good = await createReleaseLineFixture({ line });
  const missing = await createReleaseLineFixture({ line, includeRequired: false });
  const mixed = await createReleaseLineFixture({ line, packageVersion: "0.3.0-beta.7" });
  t.after(() => Promise.all([good, missing, mixed].map((root) => rm(root, { force: true, recursive: true }))));
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(() => assertReleaseLine({ root: missing }));
  await assert.rejects(() => assertReleaseLine({ root: mixed }), /must use 0\.3\.0-beta\.8/);
});

test("Beta 9 requires all 65 packages, the A2A group, and exact versions", async (t) => {
  const line = RELEASE_LINES.find((line) => line.id === "beta9");
  const good = await createReleaseLineFixture({ line });
  const missing = await createReleaseLineFixture({ line, includeRequired: false });
  const mixed = await createReleaseLineFixture({ line, packageVersion: "0.3.0-beta.8" });
  t.after(() => Promise.all([good, missing, mixed].map((root) => rm(root, { force: true, recursive: true }))));
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(() => assertReleaseLine({ root: missing }));
  await assert.rejects(() => assertReleaseLine({ root: mixed }), /must use 0\.3\.0-beta\.9/);
});

test("Beta 10 requires all 65 packages, the A2A group, and exact versions", async (t) => {
  const line = RELEASE_LINES.find((line) => line.id === "beta10");
  const good = await createReleaseLineFixture({ line });
  const missing = await createReleaseLineFixture({ line, includeRequired: false });
  const mixed = await createReleaseLineFixture({ line, packageVersion: "0.3.0-beta.9" });
  t.after(() => Promise.all([good, missing, mixed].map((root) => rm(root, { force: true, recursive: true }))));
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(() => assertReleaseLine({ root: missing }));
  await assert.rejects(() => assertReleaseLine({ root: mixed }), /must use 0\.3\.0-beta\.10/);
});

test("Stable 1.0 requires all 65 packages, the A2A group, and exact versions", async (t) => {
  const line = RELEASE_LINES.find((line) => line.id === "stable1");
  const good = await createReleaseLineFixture({ line });
  const missing = await createReleaseLineFixture({ line, includeRequired: false });
  const mixed = await createReleaseLineFixture({ line, packageVersion: "0.3.0-beta.10" });
  t.after(() => Promise.all([good, missing, mixed].map((root) => rm(root, { force: true, recursive: true }))));
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(() => assertReleaseLine({ root: missing }));
  await assert.rejects(() => assertReleaseLine({ root: mixed }), /must use 1\.0\.0/);
});

test("Stable 1.1 requires 66 publishable packages including optional Jev and exact versions", async (t) => {
  const line=RELEASE_LINES.find(x=>x.id==="stable1-1");
  const good=await createReleaseLineFixture({line});
  const missing=await createReleaseLineFixture({line,includeRequired:false});
  const mixed=await createReleaseLineFixture({line,packageVersion:"1.0.0"});
  t.after(()=>Promise.all([good,missing,mixed].map(root=>rm(root,{force:true,recursive:true}))));
  assert.equal(await assertReleaseLine({root:good}),true);
  await assert.rejects(()=>assertReleaseLine({root:missing}));
  await assert.rejects(()=>assertReleaseLine({root:mixed}),/must use 1\.1\.0/);
  const file=path.join(good,"config/public-packages.json");
  const catalog=JSON.parse(await readFile(file,"utf8"));
  const jev=catalog.packages.find(p=>p.name==="@agentplat/assessor-typesafe");
  jev.publish=false;jev.packSmoke=false;
  await assert.rejects(()=>assertReleaseLine({root:good,catalog}));
  jev.publish=true;jev.packSmoke=true;
  await assert.rejects(()=>assertReleaseLine({root:good,catalog,rootManifest:{version:"1.0.0"}}));
});

test("Stable 1.2 preserves the 66-package cohort and rejects mixed or unpublished members", async (t) => {
  const line = RELEASE_LINES.find(x => x.id === "stable1-2");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({ line, packageVersion: "1.1.0" });
  const missing = await createReleaseLineFixture({ line, includeRequired: false });
  t.after(() => Promise.all([good, mixed, missing].map(root => rm(root, { force: true, recursive: true }))));
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(() => assertReleaseLine({ root: mixed }));
  await assert.rejects(() => assertReleaseLine({ root: missing }));
  const catalog = JSON.parse(await readFile(path.join(good, "config/public-packages.json"), "utf8"));
  catalog.packages[0].publish = false;
  await assert.rejects(() => assertReleaseLine({ root: good, catalog }));
});

async function createReleaseLineFixture({
  duplicateTrust = false,
  includeRequired = true,
  line,
  includeTrust = line.trustPackageCount === 1,
  manifestDirectoryOffset = 0,
  packageCount = line.catalogPackageCount,
  packageVersion = line.releaseVersion,
  version = line.releaseVersion,
}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "agentplat-release-line-"));
  const names = Array.from(
    { length: packageCount },
    (_, index) => `package-${index}`,
  );
  if (includeTrust) names[0] = TRUST_PACKAGE_NAME.slice("@agentplat/".length);
  if (duplicateTrust) names[1] = TRUST_PACKAGE_NAME.slice("@agentplat/".length);
  if (includeRequired) for (const [index, name] of (line.requiredPackageNames ?? []).entries()) names[index + 1] = name.slice("@agentplat/".length);
  const sortedNames = names.sort();
  const catalog = {
    schemaVersion: 2,
    packages: sortedNames.map((name) => ({
      browserEntrypoints: [],
      directory: `packages/${name}`,
      layer: "runtime",
      name: `@agentplat/${name}`,
      packSmoke: true,
      providerNeutral: true,
      publish: true,
    })),
  };
  const manifestEntries = catalog.packages.map((entry, index) => ({
    ...entry,
    directory:
      index === 0 && manifestDirectoryOffset !== 0
        ? `packages/package-${packageCount + manifestDirectoryOffset}`
        : entry.directory,
  }));

  await mkdir(path.join(root, "config"), { recursive: true });
  await Promise.all([
    writeFile(
      path.join(root, "package.json"),
      `${JSON.stringify({ name: "fixture", version }, null, 2)}\n`,
    ),
    writeFile(
      path.join(root, "config/public-packages.json"),
      `${JSON.stringify(catalog, null, 2)}\n`,
    ),
    ...manifestEntries.map(async (entry) => {
      const manifestPath = path.join(root, entry.directory, "package.json");
      await mkdir(path.dirname(manifestPath), { recursive: true });
      await writeFile(
        manifestPath,
        `${JSON.stringify(
          { name: entry.name, version: packageVersion },
          null,
          2,
        )}\n`,
      );
    }),
  ]);
  return root;
}

test("release-line guard accepts Beta 7 without removing historical Beta 6", async (t) => {
  const root = await createReleaseLineFixture({ line: BETA_7 });
  t.after(() => rm(root, { force: true, recursive: true }));
  assert.equal(await assertReleaseLine({ root }), true);
});

test("Beta 7 rejects an unknown 62-package release version", async (t) => {
  const root = await createReleaseLineFixture({
    line: BETA_7,
    version: "0.3.0-beta.99",
  });
  t.after(() => rm(root, { force: true, recursive: true }));
  await assert.rejects(
    () => assertReleaseLine({ root }),
    /requires root version/,
  );
});

test("release-line guard accepts only the complete additive A2A registry group", async (t) => {
  const root = await createReleaseLineFixture({ line: BETA_7 });
  t.after(() => rm(root, { force: true, recursive: true }));
  const catalogPath = path.join(root, "config/public-packages.json");
  const catalog = JSON.parse(await readFile(catalogPath, "utf8"));
  for (const name of ["a2a", "agent-registry", "agent-registry-postgres"]) {
    const directory = `packages/${name}`;
    await mkdir(path.join(root, directory), { recursive: true });
    await writeFile(
      path.join(root, directory, "package.json"),
      JSON.stringify({
        name: `@agentplat/${name}`,
        version: BETA_7.releaseVersion,
      }),
    );
    catalog.packages.push({
      ...catalog.packages[0],
      name: `@agentplat/${name}`,
      directory,
    });
  }
  catalog.packages.sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  await writeFile(catalogPath, JSON.stringify(catalog));
  assert.equal(await assertReleaseLine({ root }), true);
  catalog.packages.find((entry) => entry.name === "@agentplat/a2a").name =
    "@agentplat/unrelated";
  await assert.rejects(assertReleaseLine({ root, catalog }), /requires an explicitly supported package cohort/);
});

test("Stable 1.3 requires both runner packages, all 68 publishable manifests and exact versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-3");
  const good = await createReleaseLineFixture({ line });
  const missing = await createReleaseLineFixture({
    line,
    includeRequired: false,
  });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.2.0",
  });
  t.after(() =>
    Promise.all(
      [good, missing, mixed].map((root) =>
        rm(root, { force: true, recursive: true }),
      ),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(() => assertReleaseLine({ root: missing }));
  await assert.rejects(
    () => assertReleaseLine({ root: mixed }),
    /must use 1\.3\.0/,
  );
  const catalog = JSON.parse(
    await readFile(path.join(good, "config/public-packages.json"), "utf8"),
  );
  const runner = catalog.packages.find(
    (entry) => entry.name === "@agentplat/runner",
  );
  runner.publish = false;
  runner.packSmoke = false;
  await assert.rejects(() => assertReleaseLine({ root: good, catalog }));
});

test("Stable 1.4 requires one complete 68-package cohort and rejects mixed 1.3 versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-4");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.3.0",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.4\.0/);
});

test("Stable 1.4 artifacts cohort includes Planner packages and preserves all published package requirements", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-4-artifacts");
  const good = await createReleaseLineFixture({ line });
  const missing = await createReleaseLineFixture({ line, includeRequired: false });
  t.after(() => Promise.all([good, missing].map((root) => rm(root, { force: true, recursive: true }))));
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(() => assertReleaseLine({ root: missing }));
});

test("Stable 1.5 requires all 70 packages and rejects mixed 1.4 dependencies or missing adapters", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-5");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.4.0",
  });
  const missing = await createReleaseLineFixture({
    line,
    includeRequired: false,
  });
  t.after(() =>
    Promise.all(
      [good, mixed, missing].map((root) =>
        rm(root, { force: true, recursive: true }),
      ),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.5\.0/);
  await assert.rejects(assertReleaseLine({ root: missing }));
});

test("Stable 1.5.1 preserves the full cohort and rejects mixed patch versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-5-1");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.5.0",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.5\.1/);
});

test("Stable 1.6.0 preserves the full cohort and rejects mixed provider release versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-6");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.5.1",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.6\.0/);
});

test("Stable 1.7.0 preserves the full cohort and rejects mixed actor privacy release versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-7");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.6.0",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.7\.0/);
});

test("Stable 1.8.0 preserves the full cohort and rejects mixed initiative release versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-8");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.7.0",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.8\.0/);
});

test("Stable 1.9.0 preserves the full cohort and rejects mixed release versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-9");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.8.0",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.9\.0/);
});

test("Stable 1.10.0 preserves the full cohort and rejects mixed release versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-10");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.9.0",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.10\.0/);
});

test("Stable 1.11.0 preserves the full cohort and rejects mixed release versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-11");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.10.0",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.11\.0/);
});

test("Stable 1.12.0 preserves the full cohort and rejects mixed release versions", async (t) => {
  const line = RELEASE_LINES.find((entry) => entry.id === "stable1-12");
  const good = await createReleaseLineFixture({ line });
  const mixed = await createReleaseLineFixture({
    line,
    packageVersion: "1.11.0",
  });
  t.after(() =>
    Promise.all(
      [good, mixed].map((root) => rm(root, { force: true, recursive: true })),
    ),
  );
  assert.equal(await assertReleaseLine({ root: good }), true);
  await assert.rejects(assertReleaseLine({ root: mixed }), /must use 1\.12\.0/);
});
