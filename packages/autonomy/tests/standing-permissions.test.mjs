import assert from "node:assert/strict";
import test from "node:test";

import {
  InMemoryStandingPermissionStoreV1,
  StandingPermissionServiceV1,
  repeatedStandingPermissionObservationsV1,
} from "../dist/index.js";

const scope = { tenantId: "tenant-a", agentId: "agent-a", ownerId: "owner-a" };
const owner = {
  tenantId: "tenant-a",
  actorId: "owner-a",
  assurance: "authenticated_owner",
};
const match = {
  operation: "notify",
  situation: "threshold",
  recipient: "contact-a",
  labels: ["routine"],
};
const rule = {
  ...match,
  allowedLabels: ["routine"],
  excludedLabels: ["sensitive"],
  maxUses: 2,
  maxPerCase: 1,
  expiresAtMs: 200,
};
const request = (requestId, overrides = {}) => ({
  ...match,
  requestId,
  caseId: requestId,
  origin: "agent",
  payloadDigest: "sha256:" + "a".repeat(64),
  ...overrides,
});

test("confirmed review is scoped, auditable, time-bounded and revocable", async () => {
  let time = 100;
  const store = new InMemoryStandingPermissionStoreV1();
  const service = new StandingPermissionServiceV1(store, scope, () => time);
  const draft = await service.requestReview(
    "review-a",
    "Notify the contact after a threshold.",
    rule,
  );
  assert.equal(
    (await service.inspect(request("draft"))).reason,
    "missing_permission",
  );
  await assert.rejects(
    service.confirm(
      { ...owner, tenantId: "tenant-b" },
      draft.id,
      draft.reviewDigest,
    ),
    /owner_required/u,
  );
  await assert.rejects(
    service.confirm(owner, draft.id, "sha256:" + "b".repeat(64)),
    /review_mismatch/u,
  );
  await service.confirm(owner, draft.id, draft.reviewDigest);
  const other = new StandingPermissionServiceV1(
    store,
    { ...scope, agentId: "agent-b" },
    () => time,
  );
  assert.equal(
    (await other.inspect(request("other"))).reason,
    "missing_permission",
  );
  assert.equal(
    (await service.claim(request("third-party", { origin: "external" })))
      .reason,
    "untrusted_origin",
  );
  const applied = await service.claim(request("current"));
  assert.equal(applied.permissionId, draft.id);
  assert.equal(applied.reviewDigest, draft.reviewDigest);
  assert.equal(applied.verdict, "allow");
  assert.equal(
    (await service.claim(request("current"))).reason,
    "already_claimed",
  );
  assert.equal(
    (await service.claim(request("current", { recipient: "contact-b" })))
      .reason,
    "request_conflict",
  );
  assert.equal(
    (await service.claim(request("case-again", { caseId: "current" }))).reason,
    "permission_limit_reached",
  );
  assert.equal(
    (
      await service.claim(
        request("sensitive", { labels: ["routine", "sensitive"] }),
      )
    ).reason,
    "excluded_by_permission",
  );
  await service.claim(request("second"));
  assert.equal(
    (await service.claim(request("over-budget"))).reason,
    "permission_limit_reached",
  );

  const next = await service.requestReview("review-b", "Another permission.", {
    ...rule,
    expiresAtMs: 300,
  });
  await service.confirm(owner, next.id, next.reviewDigest);
  assert.equal(
    (await service.inspect(request("overlap"))).reason,
    "ambiguous_permission",
  );
  time = 200;
  assert.equal(
    (await service.inspect(request("expired"))).permissionId,
    next.id,
  );
  await service.revoke(owner, next.id);
  assert.equal(
    (await service.claim(request("revoked"))).verdict,
    "require_approval",
  );
  assert.equal(
    (await service.audit(owner)).filter(({ verdict }) => verdict === "allow")
      .length,
    2,
  );
  time -= 1;
  await assert.rejects(
    service.claim(request("clock-rollback")),
    /clock_invalid/u,
  );
});

test("a repeated pattern requires different cases and approval IDs", () => {
  const observations = [
    { ...match, caseId: "case-a", approvalId: "approval-a" },
    { ...match, caseId: "case-a", approvalId: "approval-b" },
    { ...match, caseId: "case-b", approvalId: "approval-a" },
    {
      ...match,
      caseId: "case-c",
      approvalId: "approval-c",
      recipient: "contact-b",
    },
  ];
  assert.deepEqual(
    repeatedStandingPermissionObservationsV1(observations, match),
    [],
  );
  assert.deepEqual(
    repeatedStandingPermissionObservationsV1(
      [
        ...observations,
        { ...match, caseId: "case-b", approvalId: "approval-d" },
      ],
      match,
    ),
    ["approval-a", "approval-d"],
  );
});
