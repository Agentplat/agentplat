import assert from "node:assert/strict";
import test from "node:test";
import {
  compareLatest,
  draftRelease,
  checkDeployed,
  renderPublishedCohort,
  verifyReviewCohort,
} from "../scripts/release-distribution.mjs";

const record = {
  version: "1.11.0",
  frameworkPublishedAt: "2026-12-12T03:12:05.596Z",
  sourceCommit: "a".repeat(40),
  run: "1234",
  packageCount: 71,
  method: "direct-oidc",
  upgradeNotes: "docs/releases/1.11.0-distribution.md",
  changes: "Add an optional example.",
  upgrade: "No migration required.",
  manifestDigest: null,
};

function fixture({
  tag = "v1.11.0",
  commit = record.sourceCommit,
  prerelease = false,
} = {}) {
  return async (url) => {
    if (
      url.endsWith("/framework/latest") ||
      url.endsWith("%2fframework/latest")
    ) {
      return { name: "@agentplat/framework", version: record.version };
    }
    if (url.endsWith("/releases/latest"))
      return { tag_name: tag, draft: false, prerelease };
    assert.ok(url.endsWith(`/commits/${tag}`));
    return { sha: commit };
  };
}

test("latest distribution requires a stable GitHub release at the exact published commit", async () => {
  assert.equal((await compareLatest([record], fixture())).aligned, true);
  for (const input of [
    { tag: "v0.3.0-beta.4" },
    { commit: "b".repeat(40) },
    { prerelease: true },
  ]) {
    assert.equal(
      (await compareLatest([record], fixture(input))).aligned,
      false,
    );
  }
});

test("release draft names the evidence gap and cites immutable software source", () => {
  const draft = draftRelease(record);
  assert.match(draft, /manifest digest still needs to be recovered/u);
  assert.match(draft, /AgentPlat \(1\.11\.0\) \[Software\]/u);
  assert.ok(draft.includes(`/commit/${record.sourceCommit}`));
  assert.ok(!draft.includes("zenodo"));
});

test("published maturity can lag source and is regenerated from one release record", () => {
  const input =
    "Source 1.12.0\n<!-- BEGIN PUBLISHED COHORT -->\nStale\n<!-- END PUBLISHED COHORT -->\n";
  const result = renderPublishedCohort(input, record);
  assert.match(result, /^Source 1\.12\.0/);
  assert.match(result, /AgentPlat 1\.11\.0/);
  assert.match(result, /71 packages/);
  assert.match(result, /2026-12-12 UTC/);
  assert.match(result, /actions\/runs\/1234/);
  assert.equal(renderPublishedCohort(result, record), result);
  assert.notEqual(
    renderPublishedCohort(result, { ...record, packageCount: 72 }),
    result,
  );
  assert.throws(() => renderPublishedCohort(input + input, record));
});

test("npm review must use the published cohort including nested transitive dependencies", () => {
  const dependencies = { "@agentplat/rooms": record.version };
  const lock = {
    packages: {
      "": { dependencies },
      "node_modules/@agentplat/rooms": { version: record.version },
    },
  };
  verifyReviewCohort(record.version, { dependencies }, lock);
  assert.throws(
    () => verifyReviewCohort("1.12.0", { dependencies }, lock),
    /must pin/,
  );
  lock.packages["node_modules/a/node_modules/@agentplat/core"] = {
    version: "1.0.0",
  };
  assert.throws(
    () => verifyReviewCohort(record.version, { dependencies }, lock),
    /Mixed review cohort/,
  );
});

test("deployed checks reject stale discovery, wrong source and mixed portal versions", async () => {
  const release = { ...record, packageCount: 2 };
  const link = "https://doc.agentplat.com/releases/" + release.version;
  const context =
    "## Current release\n[AgentPlat 1.11.0](" + link + ")\n## Archive\n1.0.0";
  const api = {
    version: release.version,
    sourceCommit: release.sourceCommit,
    packages: ["one", "two"].map((name) => ({
      name,
      version: release.version,
    })),
  };
  const pages = {
    "https://agentplat.com/": `<a id="current-release" href="${link}">1.11.0 verified release</a>`,
    "https://agentplat.com/llms.txt": context,
    "https://agentplat.com/ai/context.md": context,
    "https://doc.agentplat.com/ai/context.md": "AgentPlat 1.11.0, 2 packages.",
    "https://doc.agentplat.com/raw/public-api.json": JSON.stringify(api),
    [link]: "AgentPlat 1.11.0 verified distribution",
  };
  const run = () => checkDeployed(release, async (url) => pages[url]);
  await run();
  for (const [key, text] of Object.entries(pages)) {
    pages[key] = text.replaceAll("1.11.0", "1.0.0");
    await assert.rejects(run());
    pages[key] = text;
  }
  const catalog = "https://doc.agentplat.com/raw/public-api.json";
  pages[catalog] = JSON.stringify({ ...api, sourceCommit: "b".repeat(40) });
  await assert.rejects(run());
  api.packages[1].version = "1.0.0";
  pages[catalog] = JSON.stringify(api);
  await assert.rejects(run(), /Mixed portal/);
});
