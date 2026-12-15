import assert from "node:assert/strict";
import test from "node:test";
import { createSessionRegistry } from "@agentplat/sessions/http";
import {
  MemoryRevisionServiceV1,
  InMemoryMemoryRevisionStoreV1,
  ScheduledFollowupServiceV1,
  InMemoryScheduledFollowupStoreV1,
} from "@agentplat/rooms";
import {
  ActionApprovalServiceV1,
  InMemoryActionApprovalRepositoryV1,
  createActionApprovalAssessmentResolverV1,
} from "@agentplat/inference-control/action-approvals";
import {
  target,
  grant,
  scope,
  requester,
} from "../../tests/helpers/action-approval-fixtures.mjs";

test("offboarding fences pending work and requires a fresh decision from the accepting owner", async () => {
  const { tenantId } = scope;
  const outgoing = "first-owner",
    incoming = "next-owner",
    worker = "worker";
  const active = new Set([outgoing, incoming, worker, requester.actorId]);
  const now = "2026-12-15T00:00:00.000Z";
  const audit = [];
  let owner = outgoing,
    revision = 1;
  const sessions = createSessionRegistry();
  const oldSession = await sessions.create();
  const memory = new MemoryRevisionServiceV1(
    new InMemoryMemoryRevisionStoreV1(),
    {
      authenticate: async (id) =>
        active.has(id)
          ? { tenantId, actor: { actorId: id, actorType: "human" } }
          : null,
      authorize: async (principal) => principal.actor.actorId === owner,
    },
    { clock: () => new Date(now) },
  );
  for (const personal of [true, false]) {
    await memory.append(outgoing, {
      memoryId: personal ? "private" : "shared",
      operationId: "create",
      expectedRevision: null,
      subject: { type: "agent", id: "writer" },
      audience: personal
        ? { kind: "personal", subjectId: outgoing }
        : { kind: "shared", scopeType: "workspace", scopeId: "review" },
      content: personal ? "Personal preference" : "Shared review policy",
      evidenceRefs: ["source:1"],
      observedAt: now,
      validFrom: now,
      status: "active",
      reason: "Synthetic onboarding",
    });
  }
  const approvalStore = new InMemoryActionApprovalRepositoryV1();
  const approvals = new ActionApprovalServiceV1(approvalStore, {
    resolve: async (id) =>
      active.has(id)
        ? {
            tenantId,
            actorId: id,
            kind: id === requester.actorId ? "agent" : "person",
          }
        : null,
    canRequest: async (p) => p.actorId === requester.actorId,
    canDecide: async (p, record) =>
      p.actorId === owner &&
      record.target.authorityDigest === currentTarget().authorityDigest,
  });
  const currentTarget = () =>
    target({ authority: { agent: 1, connector: 1, organization: revision } });
  async function request(id, time) {
    const r = await approvals.request(requester.actorId, {
      approvalId: id,
      target: currentTarget(),
      createdAtMs: time,
      expiresAtMs: 1000,
    });
    return {
      tenantId,
      approvalId: id,
      targetDigest: r.targetDigest,
      decision: "approved",
      nowMs: time + 1,
    };
  }
  const oldDecision = await approvals.decide(
    outgoing,
    await request("first", 1),
  );
  const inFlight = await request("in-flight", 3);
  const assess = async (record, time) =>
    createActionApprovalAssessmentResolverV1({
      repository: approvalStore,
      approvalId: async () => record.approvalId,
      base: {
        assessorId: "local",
        assessorVersion: 1,
        consumeCurrent: async () => true,
      },
      currentTarget: async () => (owner ? currentTarget() : null),
    }).consumeCurrent(grant(record, "grant:" + record.approvalId), time);

  const delivered = [];
  const jobs = new ScheduledFollowupServiceV1(
    new InMemoryScheduledFollowupStoreV1(),
    {
      authenticate: async (id) =>
        active.has(id) ? { tenantId, actorId: id } : null,
      authorize: async (p, req) =>
        req.roomIds.every((id) => id === "review") &&
        (p.actorId === owner ||
          (p.actorId === worker && req.operation !== "schedule")),
      isCurrent: async (_, r) =>
        r.subjectRevision === revision && r.action.notice.recipientId === owner,
    },
    {
      async deliver(r, call) {
        await call.assertCurrent();
        delivered.push(r.action.notice.recipientId);
        return { receiptReference: "receipt:" + r.id };
      },
    },
    { clock: () => new Date(now) },
  );
  function schedule(id) {
    return jobs.replace(id, {
      subjectId: "shared-review",
      subjectRevision: revision,
      roomId: "review",
      operationId: "transfer-" + revision,
      expectedRevision: revision === 1 ? null : 1,
      activations: [
        {
          key: "due",
          at: now,
          action: {
            kind: "notice",
            notice: {
              recipientId: id,
              channel: "local",
              title: "Pending review",
              body: "Check shared draft",
              references: ["shared"],
            },
          },
        },
      ],
    });
  }
  await schedule(outgoing);
  assert.equal((await jobs.activateDue(worker, ["review"])).queued, 1);
  await assert.rejects(memory.read(incoming, "shared"));

  // Revoke before transfer. The worker must also stop while no owner is assigned.
  active.delete(outgoing);
  owner = null;
  revision++;
  audit.push({ event: "revoked", actor: outgoing, revision });
  await sessions.stop(oldSession.sessionId, "owner left");
  await sessions.release(oldSession.sessionId);
  assert.ok(oldSession.stopSignal.aborted);
  assert.equal(await sessions.get(oldSession.sessionId), undefined);
  await assert.rejects(memory.read(outgoing, "private"));
  await assert.rejects(schedule(outgoing), { code: "UNAUTHORIZED" });
  await jobs.drain(worker, ["review"]);
  assert.deepEqual(delivered, []);
  assert.equal(await assess(oldDecision, 4), false);

  // Accept only the shared subject. Never copy a personal audience or live session.
  function accept(actor) {
    if (owner || actor !== incoming || !active.has(actor))
      throw Error("Transfer denied");
    owner = actor;
    audit.push({ event: "accepted", actor, revision });
  }
  assert.throws(() => accept(outgoing), /denied/);
  accept(incoming);
  assert.throws(() => accept(incoming), /denied/);
  assert.equal((await memory.read(incoming, "shared")).actorId, outgoing);
  await assert.rejects(memory.read(incoming, "private"));
  await assert.rejects(memory.read(outgoing, "shared"));
  assert.equal(await assess(oldDecision, 5), false);
  const prior = await approvalStore.load(tenantId, "first");
  assert.equal(prior.status, "invalidated");
  assert.equal(prior.decidedBy, outgoing);
  await assert.rejects(approvals.decide(incoming, inFlight), /forbidden/);
  assert.equal(
    (await approvalStore.load(tenantId, "in-flight")).status,
    "pending",
  );
  const pending = await request("second", 6);
  await assert.rejects(approvals.decide(outgoing, pending), /forbidden/);
  const renewed = await approvals.decide(incoming, pending);
  assert.equal(await assess(renewed, 8), true);
  await schedule(incoming);
  assert.equal((await jobs.activateDue(worker, ["review"])).queued, 1);
  await jobs.drain(worker, ["review"]);
  await jobs.drain(worker, ["review"]);
  assert.deepEqual(delivered, [incoming]);
  assert.deepEqual(
    audit.map((e) => e.event),
    ["revoked", "accepted"],
  );
});
