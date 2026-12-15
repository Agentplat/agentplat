import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import {
  InMemoryScheduledFollowupStoreV1,
  InMemorySharedBudgetStoreV1,
} from "@agentplat/rooms";
import {
  InMemoryActionAdmissionStoreV1,
  createActionAdmissionDispatcherV1,
} from "@agentplat/inference-control/action-admission";
import {
  actionInputDigest,
  createActionGrantV1,
} from "@agentplat/inference-control/tools";
import {
  accounts,
  configure,
  fences,
  request,
  snapshot,
  tenantId,
} from "../../tests/helpers/action-admission-scenarios.mjs";
import { operationsFixture } from "../../tests/helpers/planner-operations-scenarios.mjs";

import {
  ActionApprovalServiceV1,
  createActionApprovalAssessmentResolverV1,
  InMemoryActionApprovalRepositoryV1,
} from "@agentplat/inference-control/action-approvals";
import {
  ActorRoomConversations,
  InMemoryRoomConversationStore,
} from "@agentplat/rooms";
import {
  access as approvalAccess,
  binding,
  scope,
  target,
} from "../../tests/helpers/action-approval-fixtures.mjs";

test("pause permits reconciliation while blocking new dispatch and old authority", async () => {
  const store = new InMemoryActionAdmissionStoreV1();
  const service = await configure(store);
  const organizationFence = fences.find(({ kind }) => kind === "organization");
  let dispatches = 0;
  let quote = (id) => request(id, { inputDigest: actionInputDigest({}) });
  const dispatcher = createActionAdmissionDispatcherV1({
    service,
    quote: async ({ permit }) => quote(permit.grantId.slice("grant:".length)),
    downstream: {
      dispatcherId: "synthetic",
      dispatcherVersion: 1,
      fencingMode: "local_only",
      async dispatch() {
        dispatches += 1;
        if (dispatches === 1) throw new Error("response lost after send");
        return { ok: true, value: { written: true } };
      },
    },
  });
  const dispatch = (id) => {
    const {
      grantId,
      gatewayId,
      scopeDigest,
      dispatchAttemptId,
      idempotencyKey,
      actionDigest,
    } = quote(id);
    return dispatcher.dispatch({
      input: {},
      context: { tenant: { tenantId } },
      permit: {
        grantId,
        gatewayId,
        scopeDigest,
        dispatchAttemptId,
        idempotencyKey,
        actionDigest,
      },
    });
  };
  await assert.rejects(dispatch("in-flight"), /response lost/);
  await service.configureFence(tenantId, {
    ...organizationFence,
    epoch: 2,
    active: false,
  });
  await assert.rejects(dispatch("pause-first"), /action_fence_stale/);
  await assert.rejects(dispatch("in-flight"), /already_admitted/);
  assert.equal(dispatches, 1);

  const held = await snapshot(store);
  const [unknown] = held.effects;
  assert.equal(unknown.status, "indeterminate");
  assert.deepEqual(
    held.budgets.map(({ usedUnits }) => usedUnits),
    [1, 10],
  );
  await assert.rejects(
    service.reconcile(tenantId, unknown.request.effectId, async () => null),
    /action_reconciliation_unverified/,
  );
  assert.deepEqual(await snapshot(store), held);

  // The synthetic destination has fenced the original attempt and confirmed it cannot apply.
  const proof = {
    requestDigest: unknown.requestDigest,
    outcome: "not_applied",
    proofRef: "synthetic:terminal-receipt",
  };
  const reconcile = () =>
    service.reconcile(tenantId, unknown.request.effectId, async () => proof);
  const first = await reconcile();
  const second = await reconcile();
  assert.deepEqual(first, second);
  assert.equal(first.status, "not_applied");
  assert.deepEqual(
    (await snapshot(store)).budgets.map(({ usedUnits }) => usedUnits),
    accounts.map(() => 0),
  );
  assert.equal(dispatches, 1);

  await service.configureFence(tenantId, {
    ...organizationFence,
    epoch: 3,
    active: true,
  });
  await assert.rejects(dispatch("stale-after-reopen"), /action_fence_stale/);
  quote = (id) =>
    request(id, {
      inputDigest: actionInputDigest({}),
      fences: fences.map((fence) =>
        fence.kind === "organization" ? { ...fence, epoch: 3 } : fence,
      ),
    });
  assert.equal((await dispatch("fresh-after-reopen")).ok, true);
  assert.equal(dispatches, 2);
  assert.deepEqual(
    (await snapshot(store)).effects.find(
      ({ request }) => request.effectId === "in-flight",
    ),
    first,
  );
});

test("protected operations require confirmed minimal audit records through collector recovery", () => {
  const events = new Map();
  const key = randomBytes(32);
  let available = false;
  let advanceAttempts = 0;
  const approvedEvent = {
    kind: "share_authorized",
    // The host allocates this operation identity after authenticating the caller.
    operationId: randomUUID(),
    text: "A synthetic draft addressed to person@example.invalid",
    actor: "person@example.invalid",
  };
  const publish = ({ kind, operationId }) => {
    assert.equal(kind, "share_authorized");
    assert.equal(operationId, approvedEvent.operationId);
    const operationRef = createHmac("sha256", key)
      .update(operationId)
      .digest("hex");
    if (!available) throw new Error("audit unavailable");
    const record = { schemaVersion: 1, kind, operationRef };
    events.set(operationRef, record);
  };
  const attempt = (event) => {
    publish(event);
    advanceAttempts += 1;
  };
  assert.throws(() => attempt(approvedEvent), /audit unavailable/);
  assert.equal(advanceAttempts, 0);
  assert.equal(events.size, 0);

  available = true;
  attempt(approvedEvent);
  publish(approvedEvent); // Duplicate delivery of the same authorization record.
  assert.equal(advanceAttempts, 1);
  assert.equal(events.size, 1);
  const [record] = events.values();
  assert.deepEqual(Object.keys(record), [
    "schemaVersion",
    "kind",
    "operationRef",
  ]);
  assert.doesNotMatch(
    JSON.stringify(record),
    /example\.invalid|synthetic draft/,
  );
  assert.ok(!JSON.stringify(record).includes(approvedEvent.operationId));
  assert.throws(() => publish({ ...approvedEvent, kind: approvedEvent.text }));
  assert.equal(events.size, 1);
});

test("each model attempt requires a reviewed route for the data class", async () => {
  // This fixture allows one explicitly configured local receiver. It never opens a socket.
  const reviewed = Object.freeze({
    organization: "organization-a",
    dataClass: "synthetic-draft",
    recipient: "local-model",
    region: "local",
    retention: "none",
    revision: 1,
  });
  let arrived = 0;
  const invoke = async (route) => {
    assert.ok(
      Object.entries(reviewed).every(
        ([field, value]) => route[field] === value,
      ),
      "route unapproved",
    );
    arrived += 1;
    throw new Error("local model unavailable");
  };

  await assert.rejects(invoke(reviewed), /local model unavailable/);
  for (const retry of [
    { recipient: "remote-fallback", region: "unknown" },
    { retention: "unknown" },
    { revision: 2 },
    { organization: "organization-b" },
    { dataClass: "private-conversation" },
  ]) {
    await assert.rejects(invoke({ ...reviewed, ...retry }), /route unapproved/);
  }
  assert.equal(arrived, 1);
});

test("period close binds rates and charges late usage to the original period", async () => {
  const { budget, owner, worker, period, call, setTime } = operationsFixture({
    budget: new InMemorySharedBudgetStoreV1(),
    followup: new InMemoryScheduledFollowupStoreV1(),
  });
  // Synthetic prices in USD micros per billing unit, assigned when the request is quoted.
  const tariffs = Object.freeze({ october: 5, november: 6 });
  const usage = (revision, units) => ({
    costMicros: tariffs[revision] * units,
    inputTokens: units,
    outputTokens: 0,
  });
  async function admit(id, revision, maximumUnits) {
    const result = await budget.admit(
      worker,
      call(id, {
        category: "model",
        maximumMicros: tariffs[revision] * maximumUnits,
        reference: `quote:${revision}:${id}`,
      }),
    );
    assert.equal(result.admitted, true);
    return result.reservation;
  }
  await budget.configure(owner, period({ limitMicros: 100 }));
  await budget.settle(
    worker,
    await admit("settled", "october", 8),
    usage("october", 8),
  );
  const unresolved = await admit("late", "october", 4);
  await budget.uncertain(worker, unresolved);
  await budget.settle(
    worker,
    await admit("overrun", "october", 6),
    usage("october", 7),
  );
  const partialClose = await budget.read(owner, "pilot", "october");
  assert.deepEqual(
    [partialClose.spentMicros, partialClose.heldMicros, partialClose.overrun],
    [75, 20, true],
  );
  assert.equal(
    (await budget.admit(worker, call("blocked", { maximumMicros: 1 }))).reason,
    "overrun",
  );

  const boundary = "2026-11-01T03:00:00.000Z";
  await budget.configure(
    owner,
    period({
      id: "november",
      operationId: "configure-november",
      startsAt: boundary,
      endsAt: "2026-12-01T03:00:00.000Z",
      limitMicros: 100,
    }),
  );
  setTime(boundary);
  await budget.settle(
    worker,
    await admit("new-rate", "november", 1),
    usage("november", 1),
  );
  const proof = {
    proofRefs: ["statement:october:late"],
    outcome: { kind: "spent", usage: usage("october", 4) },
  };
  await budget.reconcile(owner, "pilot", "late", proof);
  await budget.reconcile(owner, "pilot", "late", proof);

  // Independently supplied statement in billing micros.
  const statement = { october: 95, november: 6 };
  for (const [id, billed] of Object.entries(statement)) {
    const report = await budget.read(owner, "pilot", id);
    assert.deepEqual([report.spentMicros - billed, report.heldMicros], [0, 0]);
  }
});

test("sharing reviews exact content and audience, then rechecks the source revision", async () => {
  const requester = { tenantId: "tenant:1", actorId: "author", kind: "person" };
  const approver = { ...requester, actorId: "room-owner" };
  const recipient = { ...requester, actorId: "recipient" };
  const members = new Set([
    requester.actorId,
    approver.actorId,
    recipient.actorId,
  ]);
  const conversations = new ActorRoomConversations(
    new InMemoryRoomConversationStore(),
    async ({ actorId }) => members.has(actorId),
  );
  const authorContext = { ...requester, roomId: "room" };
  const draft = await conversations.create(authorContext);
  await conversations.append(authorContext, draft.id, {
    content: "Synthetic paragraph",
  });
  await assert.rejects(
    conversations.read({ ...recipient, roomId: "room" }, draft.id),
    { code: "FORBIDDEN" },
  );

  const approvals = new InMemoryActionApprovalRepositoryV1();
  const service = new ActionApprovalServiceV1(approvals, {
    ...approvalAccess,
    canDecide: async (actor) => actor.actorId === approver.actorId,
  });
  const preview = async (audience) => {
    const current = await conversations.read(authorContext, draft.id);
    assert.ok(audience.every((actorId) => members.has(actorId)));
    return {
      conversationId: current.id,
      revision: current.revision,
      content: current.messages.map(({ content }) => content),
      audience: [...audience].sort(),
    };
  };
  let publication;
  let attempt = 0;
  for (const change of ["audience", "source", "none"]) {
    const audience = [recipient.actorId];
    const shown = await preview(audience);
    assert.equal(shown.content[0], "Synthetic paragraph");
    assert.deepEqual(shown.audience, ["recipient"]);
    const quote = await service.request(requester, {
      approvalId: `approval:${++attempt}`,
      target: target({ input: shown }),
      createdAtMs: 1,
      expiresAtMs: 1000,
    });
    const decision = {
      tenantId: requester.tenantId,
      approvalId: quote.approvalId,
      targetDigest: quote.targetDigest,
      decision: "approved",
      nowMs: 2,
    };
    await assert.rejects(service.decide(requester, decision));
    const reviewed = await service.decide(approver, decision);
    assert.equal(reviewed.decidedBy, approver.actorId);

    if (change === "audience") audience.push(approver.actorId);
    if (change === "source")
      await conversations.append(authorContext, draft.id, {
        content: "Another paragraph",
      });
    const current = await preview(audience);
    const verify = createActionApprovalAssessmentResolverV1({
      repository: approvals,
      base: {
        assessorId: "synthetic-policy",
        assessorVersion: 1,
        consumeCurrent: async () => true,
      },
      approvalId: async () => quote.approvalId,
      currentTarget: async () => target({ input: current }),
    });
    const grant = createActionGrantV1({
      grantId: `grant:${attempt}`,
      scope,
      binding,
      input: shown,
      assessmentRequestId: `assessment-request:${attempt}`,
      assessmentId: `assessment:${attempt}`,
      assessmentTargetDigest: reviewed.targetDigest,
      idempotencyKey: `share:${attempt}`,
      issuedAtLogicalMs: 3,
      expiresAtLogicalMs: 100,
    });
    if (await verify.consumeCurrent(grant, 3)) {
      publication = current;
    }
    if (change !== "none") {
      assert.equal(publication, undefined);
      assert.equal(
        (await approvals.load(requester.tenantId, quote.approvalId)).status,
        "invalidated",
      );
    } else {
      assert.deepEqual(publication, shown);
    }
  }
});
