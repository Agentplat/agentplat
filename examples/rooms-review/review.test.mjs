import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { decisionModel } from "./public/view.mjs";
import { checkWalkthrough } from "./check-walkthrough.mjs";
import { createReviewApp } from "./review.mjs";
import { openPurchaseWorkflow } from "./orchestrator.mjs";

const current = (view) => view.revisions.at(-1);
const change = (app, view, command, extra = {}) => app.command(view.caseId, view.revision, {
  command, reason: "Synthetic review note.", ...extra,
});
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "rooms-review-test-"));
  t.after(() => rmSync(dir, { recursive: true }));
  return { room: join(dir, "room.sqlite"), host: join(dir, "host.sqlite") };
}

test("the Room recovers exact decisions and only task authorization commits a local effect", async (t) => {
  const files = fixture(t);
  let app = createReviewApp(files.room);
  t.after(() => app.close());
  let view = await app.get("proposal");
  const stale = view;
  view = await change(app, view, "revise", { requirement: 4 });
  assert.equal(current(view).content.Duration, "4 weeks");
  assert.equal(view.revisions[0].artifactApproval.status, "needs_revision");
  await assert.rejects(change(app, stale, "approve", { approvalId: current(stale).artifactApproval.id }),
    { statusCode: 409 });
  await assert.rejects(change(app, view, "authorize-effect", { approvalId: current(view).effectApproval.id }),
    { statusCode: 409 });
  view = await change(app, view, "deny-effect", { approvalId: current(view).effectApproval.id });
  const denied = current(view).effectApproval.id;
  await assert.rejects(change(app, view, "authorize-effect", { approvalId: denied }), { statusCode: 409 });
  app.close();
  app = createReviewApp(files.room);
  view = await app.get("proposal");
  assert.equal(current(view).effectApproval.id, denied);
  assert.equal(current(view).effectApproval.status, "rejected");
  view = await change(app, view, "revise", { requirement: 5 });
  const approvalId = current(view).artifactApproval.id;
  await assert.rejects(change(app, view, "approve", { approvalId: current(stale).artifactApproval.id }),
    { statusCode: 409 });
  view = await change(app, view, "approve", { approvalId });
  const receipt = await app.receipt("proposal");
  assert.equal(receipt.effects.length, 0);
  assert.equal(checkWalkthrough(receipt).deniedRevision, 2);
  assert.equal(receipt.decisions.find((approval) => approval.id === denied).artifactVersion, 2);
  assert.match(receipt.decisions.find((approval) => approval.id === approvalId).contentDigest, /^sha256:[0-9a-f]{64}$/);
  const other = createReviewApp(files.room);
  try {
    const collisions = await Promise.allSettled([app, other].map((client) =>
      change(client, view, "authorize-effect", { approvalId: current(view).effectApproval.id })));
    assert.equal(collisions.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(collisions.find((result) => result.status === "rejected").reason.statusCode, 409);
  } finally {
    other.close();
  }
  const { effects } = await app.receipt("proposal");
  assert.deepEqual(effects.map((effect) => effect.version), [3]);
});

test("purchase uses its own policy and handoff exposes only selected evidence", async (t) => {
  const app = createReviewApp(":memory:");
  t.after(() => app.close());
  const [proposal, purchase] = await Promise.all([app.get("proposal"), app.get("purchase")]);
  assert.equal(current(purchase).content.Payment, "Forward for separate finance review");
  assert.equal(current(proposal).content.Oversight, "Human review every Friday");
  await assert.rejects(change(app, purchase, "revise", { requirement: 4 }), { statusCode: 400 });
  await assert.rejects(change(app, proposal, "revise", { requirement: 500 }), { statusCode: 400 });
  const shared = await change(app, purchase, "share");
  assert.deepEqual(shared.handoff.shared.evidence, purchase.handoff.preview);
  assert.equal(shared.handoff.audience, "Members of this Room");
  assert.doesNotMatch(JSON.stringify(shared), /comparing suppliers/);
  assert.equal(shared.timeline.filter((entry) => entry.type === "handoff_shared").length, 1);
  assert.equal((await app.get("proposal")).handoff.shared, null);
  const changed = await change(app, shared, "request-changes", { approvalId: current(shared).artifactApproval.id });
  assert.equal(current(changed).artifactApproval.status, "needs_revision");
  const redrafted = await change(app, changed, "revise", { requirement: current(changed).requirement });
  assert.equal(current(redrafted).version, 2);
  const reassigned = await change(app, redrafted, "reassign");
  const approved = await change(app, reassigned, "approve", { approvalId: current(reassigned).artifactApproval.id });
  assert.equal(current(approved).artifactApproval.decidedBy, "purchase-backup");
  assert.equal(approved.timeline.filter((entry) => entry.type === "review_reassigned").length, 1);
});

test("source import, concurrent update, refresh and withdrawal preserve one decision per revision", async (t) => {
  const app = createReviewApp(":memory:");
  t.after(() => app.close());
  let view = await app.get("purchase");
  const initial = current(view);
  assert.equal(initial.source.id, "purchase-source");
  const collisions = await Promise.allSettled(["Replacement quote", "Competing quote"].map((reason) =>
    change(app, view, "update-source", { reason })));
  assert.equal(collisions.filter((result) => result.status === "fulfilled").length, 1);
  view = await app.get("purchase");
  assert.equal(view.source.revision, 2);
  assert.equal(current(view).source.revision, 1);
  await assert.rejects(change(app, view, "approve", { approvalId: initial.artifactApproval.id }),
    { statusCode: 409 });
  view = await change(app, view, "refresh-source");
  assert.equal(current(view).source.revision, 2);
  assert.notEqual(current(view).source.digest, initial.source.digest);
  assert.equal(view.operations.find((entry) => entry.id === "source").status, "Resolved");
  assert.equal(view.handoff.preview.Finding, view.source.finding);
  view = await change(app, view, "approve", { approvalId: current(view).artifactApproval.id });
  view = await change(app, view, "withdraw-source");
  assert.equal(current(view).artifactApproval.status, "approved");
  assert.equal(current(view).effectApproval.status, "rejected");
  assert.equal(decisionModel(view).canAuthorize, false);
  assert.equal((await app.receipt("purchase")).decisions.filter((decision) =>
    decision.targetType === "artifact" && decision.status === "approved").length, 1);
  await assert.rejects(change(app, view, "revise", { requirement: 500 }), { statusCode: 409 });
});

test("an operator can resolve stale source, elapsed window and denied effect with history", async (t) => {
  let time = Date.UTC(2026, 0, 1);
  const app = createReviewApp(":memory:", { clock: () => new Date(time) });
  t.after(() => app.close());
  let view = await app.get("proposal");
  view = await change(app, view, "deny-effect", { approvalId: current(view).effectApproval.id });
  view = await change(app, view, "acknowledge-denial", { version: 1 });
  view = await change(app, view, "update-source", { reason: "The service lead now reviews on Thursday." });
  assert.equal(view.operations.find((entry) => entry.id === "source").status, "Blocked");
  view = await change(app, view, "refresh-source");
  time += 3_600_001;
  view = await app.get("proposal");
  assert.equal(view.operations.find((entry) => entry.id === "expired").status, "Expired");
  assert.equal(decisionModel(view, time).canApprove, false);
  await assert.rejects(change(app, view, "approve", { approvalId: current(view).artifactApproval.id }),
    { statusCode: 409 });
  view = await change(app, view, "reopen-review");
  assert.equal(view.revisions.at(-2).artifactApproval.status, "expired");
  assert.equal(current(view).artifactApproval.status, "requested");
  assert.deepEqual(view.operations.map((entry) => [entry.id, entry.status]).sort(),
    [["denial-1", "Resolved"], ["expired", "Resolved"], ["source", "Resolved"]]);
  for (const kind of ["approval_expired", "source_updated", "denial_acknowledged"]) {
    assert.ok(view.timeline.some((entry) => entry.type === kind));
  }
});

test("the host resumes its purchase step from a Room decision and reverses only its own output", async (t) => {
  const files = fixture(t);
  let app = createReviewApp(files.room);
  let host = openPurchaseWorkflow(files.host, app);
  t.after(() => { host.close(); app.close(); });
  assert.equal((await host.start()).stage, "awaiting_review");
  assert.equal((await host.resume()).applied_cap, null);
  host.close();
  app.close();
  app = createReviewApp(files.room);
  host = openPurchaseWorkflow(files.host, app);
  const view = await app.get("purchase");
  const approval = current(view).artifactApproval;
  await change(app, view, "approve", { approvalId: approval.id });
  const resumed = await host.resume();
  assert.equal(resumed.applied_cap, 800);
  assert.equal(resumed.decision_id, approval.id);
  assert.deepEqual(await host.resume(), resumed);
  const reversed = host.rollback();
  assert.equal(reversed.stage, "rolled_back");
  assert.equal(reversed.applied_cap, null);
  assert.equal(current(await app.get("purchase")).artifactApproval.status, "approved");
  assert.deepEqual(await host.resume(), reversed);
});
