import assert from "node:assert/strict";
import test from "node:test";
import { createReceiptExample } from "./planner.mjs";

async function queue(example, service = example.startWorker()) {
  await service.planner.runOnce(example.scope);
  const view = await service.inspect();
  assert.equal(view.stage, "queued");
  return view.deliveryId;
}

async function approvalStatus({ rooms, scope, approval }) {
  const state = await rooms.getRoomState(scope.tenantId, scope.roomId);
  return state.approvals.find((item) => item.id === approval.id).status;
}

test("Planner preparation and interrupted enqueue preserve a single delivery identity", async () => {
  const example = await createReceiptExample();
  const interrupted = example.startWorker({
    afterEnqueue() {
      throw Error("Lost the enqueue acknowledgement");
    },
  });
  const prepared = await interrupted.inspect();
  assert.deepEqual(prepared, {
    noticeId: prepared.noticeId,
    stage: "prepared",
  });
  await interrupted.planner.runOnce(example.scope);
  const queued = await interrupted.inspect();
  assert.equal(queued.stage, "queued");
  assert.equal(queued.noticeId, prepared.noticeId);
  const before = await interrupted.planner.get(example.scope);
  assert.equal(before.notifications[0].delivered, false);

  assert.equal(before.notifications[0].deliveryRetry.failures, 1);
  assert.equal(before.notifications[0].deliveryRetry.lastFailure, "delivery");
  const resumed = example.startWorker();
  example.advanceClock(999);
  const waiting = await resumed.planner.runOnce(example.scope);
  assert.equal(waiting.notifications[0].delivered, false);
  example.advanceClock(1);
  const after = await resumed.planner.runOnce(example.scope);
  assert.equal(after.notifications[0].delivered, true);
  await resumed.planner.runOnce(example.scope);
  const { items } = await resumed.followup.list(example.operator, [
    example.scope.roomId,
  ]);
  assert.deepEqual(
    items.map((item) => item.id),
    [queued.deliveryId],
  );
  assert.deepEqual(await resumed.inspect(), queued);
  assert.equal(example.destination.submissions, 0);
  assert.equal(await approvalStatus(example), "requested");
});

test("a lost destination acknowledgement is reconciled with evidence and replayed without a send", async () => {
  const example = await createReceiptExample();
  const interrupted = example.startWorker({
    afterAccept() {
      throw Error("Lost the destination acknowledgement");
    },
  });
  const id = await queue(example, interrupted);
  assert.deepEqual((await interrupted.drain()).failed, [
    { id, reason: "delivery_not_confirmed" },
  ]);
  const resumed = example.startWorker();
  assert.equal((await resumed.inspect()).stage, "uncertain");
  assert.deepEqual(await resumed.drain(), { items: [], failed: [] });
  const native = await resumed.followup.read(example.operator, id);
  const request = example.destination.reconciliation(native);
  assert.equal(request.outcome.kind, "delivered");
  const { receiptReference } = request.outcome;
  assert.deepEqual(request.proofRefs, [example.destination.acceptance(id)]);
  await assert.rejects(
    resumed.followup.reconcile(example.worker, id, request),
    { code: "FORBIDDEN" },
  );

  await assert.rejects(async () => {
    await resumed.followup.reconcile(example.operator, id, request);
    throw Error("Lost the reconciliation acknowledgement");
  }, /Lost the reconciliation/);
  const recovered = example.startWorker();
  const committed = await recovered.followup.read(example.operator, id);
  assert.deepEqual(
    await recovered.followup.reconcile(example.operator, id, request),
    committed,
  );
  await assert.rejects(
    recovered.followup.reconcile(example.operator, id, {
      ...request,
      proofRefs: ["different-proof"],
    }),
    { code: "CONFLICT" },
  );
  const view = await recovered.inspect();
  assert.equal(view.deliveryId, id);
  assert.equal(view.stage, "accepted");
  assert.equal(view.acceptanceReference, receiptReference);
  assert.equal(view.readReference, undefined);
  assert.equal(example.destination.submissions, 1);
  assert.equal(await approvalStatus(example), "requested");
});

test("an expired claim fences its late acknowledgement and keeps one accepted effect", async () => {
  const example = await createReceiptExample();
  const replacement = example.startWorker();
  let inFlight;
  let expired;
  const interrupted = example.startWorker({
    async afterAccept() {
      inFlight = (await replacement.inspect()).stage;
      example.advanceClock(1000);
      expired = (await replacement.drain()).items[0];
    },
  });
  const id = await queue(example, interrupted);
  assert.deepEqual((await interrupted.drain()).failed, [
    { id, reason: "delivery_not_confirmed" },
  ]);
  assert.equal(inFlight, "sending");
  assert.equal(expired?.id, id);
  assert.equal(expired?.status, "uncertain");
  const native = await replacement.followup.read(example.operator, id);
  assert.equal(native.status, "uncertain");
  const request = example.destination.reconciliation(native);
  await replacement.followup.reconcile(example.operator, id, request);
  assert.equal((await replacement.inspect()).stage, "accepted");
  assert.equal(example.destination.submissions, 1);
});

test("explicit refusal permits delayed retry with the same delivery ID", async () => {
  const example = await createReceiptExample();
  const interrupted = example.startWorker({ refuse: true });
  const id = await queue(example, interrupted);
  assert.equal((await interrupted.drain()).failed.length, 1);
  const resumed = example.startWorker();
  const native = await resumed.followup.read(example.operator, id);
  const request = example.destination.reconciliation(native);
  assert.equal(request.outcome.kind, "not_sent");
  assert.deepEqual(request.proofRefs, [`refused:${id}:${native.claim.token}`]);
  const requeued = await resumed.followup.reconcile(
    example.operator,
    id,
    request,
  );
  assert.equal(requeued.id, id);
  assert.equal(requeued.status, "pending");
  assert.deepEqual(await resumed.drain(), { items: [], failed: [] });
  assert.equal(example.destination.submissions, 0);
  example.advanceClock(30_000);
  assert.equal((await resumed.drain()).items[0].id, id);
  // Replaying the old acknowledgement after the successful retry cannot requeue again.
  assert.deepEqual(
    await resumed.followup.reconcile(example.operator, id, request),
    requeued,
  );
  assert.equal((await resumed.inspect()).stage, "accepted");
  assert.equal(example.destination.submissions, 1);
});

test("a schedule cancellation invalidates a queued notice before it reaches the destination", async () => {
  const example = await createReceiptExample();
  const service = example.startWorker();
  const id = await queue(example, service);
  const head = await service.cancel();
  assert.equal(head.subjectRevision, 2);
  const resumed = example.startWorker();
  assert.deepEqual(await resumed.cancel(), head);
  assert.equal((await resumed.drain()).items[0].id, id);
  assert.equal((await resumed.inspect()).stage, "canceled");
  assert.deepEqual(await resumed.drain(), { items: [], failed: [] });
  assert.equal(example.destination.submissions, 0);
  assert.equal(await approvalStatus(example), "requested");
});

test("recipient expiry cancels pending work and fences a send after claim", async () => {
  const pending = await createReceiptExample();
  const service = pending.startWorker();
  await queue(pending, service);
  pending.advanceClock(600_000);
  await service.drain();
  assert.equal((await service.inspect()).stage, "canceled");
  assert.equal(pending.destination.submissions, 0);

  const claimed = await createReceiptExample();
  const interrupted = claimed.startWorker({
    beforeSend: () => claimed.advanceClock(1),
  });
  const id = await queue(claimed, interrupted);
  claimed.advanceClock(599_999);
  assert.equal((await interrupted.drain()).failed[0].id, id);
  const resumed = claimed.startWorker();
  const native = await resumed.followup.read(claimed.operator, id);
  assert.equal(native.status, "uncertain");
  assert.equal(claimed.destination.acceptance(id), undefined);
  assert.equal(claimed.destination.reconciliation(native), undefined);
  assert.deepEqual(await resumed.drain(), { items: [], failed: [] });
  assert.equal(claimed.destination.submissions, 0);
});

test("authenticated read proof is replayable and a separate Room decision owns approval", async () => {
  const example = await createReceiptExample();
  const service = example.startWorker();
  const id = await queue(example, service);
  await assert.rejects(
    service.confirmRead(example.reader, id),
    /No accepted notice/,
  );
  await service.drain();
  assert.equal((await service.inspect()).stage, "accepted");
  await assert.rejects(
    service.confirmRead(example.worker, id),
    /current recipient/,
  );
  await assert.rejects(
    service.confirmRead(example.operator, id),
    /current recipient/,
  );
  await assert.rejects(
    service.confirmRead("reviewer", id),
    /current recipient/,
  );
  await assert.rejects(
    service.confirmRead(example.reader, "different-delivery"),
    /current recipient/,
  );

  await assert.rejects(async () => {
    await service.confirmRead(example.reader, id);
    throw Error("Lost the read acknowledgement");
  }, /Lost the read/);
  const resumed = example.startWorker();
  const reference = (await resumed.inspect()).readReference;
  assert.ok(reference);
  assert.equal(await resumed.confirmRead(example.reader, id), reference);
  assert.deepEqual(await resumed.inspect(), {
    noticeId: (await resumed.planner.get(example.scope)).notifications[0].id,
    deliveryId: id,
    stage: "read",
    acceptanceReference: example.destination.acceptance(id),
    readReference: reference,
  });
  assert.equal(await approvalStatus(example), "requested");
  example.advanceClock(600_000);
  await assert.rejects(
    resumed.confirmRead(example.reader, id),
    /current recipient/,
  );
  assert.equal((await resumed.inspect()).readReference, reference);

  await example.rooms.resolveApproval(
    example.scope.tenantId,
    example.approval.id,
    "approved",
    { decidedBy: "reviewer" },
  );
  assert.equal(await approvalStatus(example), "approved");
  assert.equal((await resumed.inspect()).stage, "read");
  assert.equal(example.destination.submissions, 1);
});
