import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createReviewApp } from "./review.mjs";
import { checkWalkthrough } from "./check-walkthrough.mjs";

async function exercise(deny) {
  const app = createReviewApp(":memory:");
  try {
    let view = await app.get("proposal");
    const command = async (name, input) => {
      view = await app.command("proposal", view.revision, {
        command: name,
        reason: "Synthetic note",
        ...input,
      });
    };
    await command("revise", { requirement: 4 });
    if (deny)
      await command("deny-effect", {
        approvalId: view.revisions.at(-1).effectApproval.id,
      });
    await command("revise", { requirement: 5 });
    await command("approve", {
      approvalId: view.revisions.at(-1).artifactApproval.id,
    });
    return await app.receipt("proposal");
  } finally {
    app.close();
  }
}

test("a superseded task is not an explicit walkthrough denial", async () => {
  const superseded = await exercise(false);
  assert.throws(() => checkWalkthrough(superseded), /Explicit denial/);
  const legacy = JSON.parse(
    await readFile(
      new URL(
        "./evidence/2026-12-14-proposal-review-receipt.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.throws(() => checkWalkthrough(legacy), /Explicit denial/);
});

test("walkthrough checks bind the three drafts and do not infer a human or restart", async () => {
  const receipt = await exercise(true);
  assert.deepEqual(checkWalkthrough(receipt), {
    deniedRevision: 2,
    approvedRevision: 3,
    effects: 0,
    restartVerified: false,
    humanParticipationVerified: false,
  });
  for (const change of [
    (r) => r.effects.push({}),
    (r) => r.decisions.pop(),
    (r) => (r.decisions[1].id = r.decisions[0].id),
    (r) => (r.decisions[3].tenantId = "other"),
    (r) => (r.decisions[3].targetId = "other"),
    (r) => (r.decisions[3].source.revision = 2),
    (r) => (r.decisions[4].targetVersion = 2),
    (r) => (r.decisions[4].contentDigest = r.decisions[0].contentDigest),
    (r) => (r.decisions[4].decidedAt = "2000-01-01T00:00:00Z"),
  ]) {
    const invalid = structuredClone(receipt);
    change(invalid);
    assert.throws(() => checkWalkthrough(invalid));
  }
});
