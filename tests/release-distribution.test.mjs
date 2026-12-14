import assert from "node:assert/strict";
import test from "node:test";
import { compareLatest, draftRelease } from "../scripts/release-distribution.mjs";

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

function fixture({ tag = "v1.11.0", commit = record.sourceCommit, prerelease = false } = {}) {
  return async (url) => {
    if (url.endsWith("/framework/latest") || url.endsWith("%2fframework/latest")) {
      return { name: "@agentplat/framework", version: record.version };
    }
    if (url.endsWith("/releases/latest")) return { tag_name: tag, draft: false, prerelease };
    assert.ok(url.endsWith(`/commits/${tag}`));
    return { sha: commit };
  };
}

test("latest distribution requires a stable GitHub release at the exact published commit", async () => {
  assert.equal((await compareLatest([record], fixture())).aligned, true);
  for (const input of [{ tag: "v0.3.0-beta.4" }, { commit: "b".repeat(40) }, { prerelease: true }]) {
    assert.equal((await compareLatest([record], fixture(input))).aligned, false);
  }
});

test("release draft names the evidence gap and cites immutable software source", () => {
  const draft = draftRelease(record);
  assert.match(draft, /manifest digest still needs to be recovered/u);
  assert.match(draft, /AgentPlat \(1\.11\.0\) \[Software\]/u);
  assert.ok(draft.includes(`/commit/${record.sourceCommit}`));
  assert.ok(!draft.includes("zenodo"));
});
