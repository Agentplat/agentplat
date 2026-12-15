import {
  InMemoryRoomPlannerStore,
  InMemoryRoomRepository,
  InMemoryScheduledFollowupStoreV1,
  RoomService,
  ScheduledFollowupServiceV1,
  createAgentRoomPlanner,
  createRoomPlannerNoticeDeliveryV1,
} from "@agentplat/rooms";
import { createDestination, receiptView } from "./receipts.mjs";

/** @typedef {import('@agentplat/rooms').ScheduledFollowupAccessV1<string>} Access */
/** @typedef {{ afterEnqueue?: () => void | Promise<void>, beforeSend?: () => void | Promise<void>, afterAccept?: () => void | Promise<void>, refuse?: boolean }} Interruptions */

export async function createReceiptExample() {
  const scope = { tenantId: "example-tenant", roomId: "review-room" };
  const { tenantId, roomId } = scope;
  const worker = "worker-session";
  const operator = "operator-session";
  const reader = "reader-session";
  const recipientId = "reviewer";
  const channel = "example-inbox";
  const sessions = new Map([
    [worker, { tenantId, actorId: "worker" }],
    [operator, { tenantId, actorId: "operator" }],
    [reader, { tenantId, actorId: recipientId }],
  ]);
  let now = Date.parse("2026-01-01T12:00:00.000Z");
  const clock = () => new Date(now);
  const grantExpiresAt = now + 600_000;
  const rooms = new RoomService({
    repository: new InMemoryRoomRepository(),
    clock,
  });
  await rooms.createRoom(tenantId, {
    id: roomId,
    title: "Review a draft",
    goal: "Obtain a human review of a synthetic draft.",
  });
  await rooms.addParticipant(tenantId, roomId, {
    id: recipientId,
    type: "human",
    displayName: "Reviewer",
    role: "reviewer",
    permissions: ["approve:room"],
  });
  const approval = await rooms.requestApproval(tenantId, roomId, {
    id: "draft-review",
    targetType: "room",
    targetId: roomId,
  });
  const reference = `approval:${approval.id}`;
  const preparedRevision = 1;
  let subjectRevision = preparedRevision;
  const plannerStore = new InMemoryRoomPlannerStore();
  const outbox = new InMemoryScheduledFollowupStoreV1();
  const destination = createDestination();
  /** @type {Map<string, import('./receipts.mjs').ReadProof>} */
  const reads = new Map();

  /** @type {Access} */
  const access = {
    authenticate: async (session) => sessions.get(session) ?? null,
    authorize: async (principal, request) =>
      principal.tenantId === tenantId &&
      request.roomIds.every((id) => id === roomId) &&
      ((principal.actorId === "worker" &&
        ["enqueue", "deliver", "read"].includes(request.operation)) ||
        (principal.actorId === "operator" &&
          ["schedule", "read", "reconcile"].includes(request.operation))),
    isCurrent: async (principal, record) => {
      if (
        principal.tenantId !== tenantId ||
        record.roomId !== roomId ||
        record.subjectId !== approval.id ||
        record.subjectRevision !== subjectRevision ||
        record.action.kind !== "notice"
      )
        return false;
      const notice = record.action.notice;
      const state = await rooms.getRoomState(tenantId, roomId);
      return (
        state.room.status === "active" &&
        state.approvals.some(
          (item) => item.id === approval.id && item.status === "requested",
        ) &&
        state.participants.some(
          (participant) =>
            participant.id === notice.recipientId &&
            participant.type === "human",
        ) &&
        notice.recipientId === recipientId &&
        notice.channel === channel &&
        now < grantExpiresAt &&
        notice.references.length === 1 &&
        notice.references[0] === reference
      );
    },
  };

  /** @param {Interruptions} [interruptions] */
  function startWorker(interruptions = {}) {
    const followup = new ScheduledFollowupServiceV1(
      outbox,
      access,
      {
        async deliver(record, call) {
          await interruptions.beforeSend?.();
          await call.assertCurrent();
          if (interruptions.refuse) {
            destination.refuse(record);
            throw Error("Destination explicitly refused before acceptance");
          }
          const acknowledgement = destination.accept(call.idempotencyKey);
          await interruptions.afterAccept?.();
          return acknowledgement;
        },
      },
      { clock, leaseMs: 1000 },
    );
    const bridge = createRoomPlannerNoticeDeliveryV1({
      service: followup,
      context: async () => worker,
      // Preserve both the subject revision and the Planner's notification identity on replay.
      prepare: async (_scope, note) => ({
        subjectId: approval.id,
        subjectRevision: preparedRevision,
        key: note.id,
        notice: {
          recipientId,
          channel,
          title: "Review requested",
          body: note.content,
          references: [reference],
        },
      }),
    });
    const planner = createAgentRoomPlanner({
      store: plannerStore,
      clock,
      authorize: async (requestScope) => {
        if (
          requestScope.tenantId !== tenantId ||
          requestScope.roomId !== roomId
        ) {
          throw Error("Unexpected fixture Room");
        }
      },
      resolveEvent: async (_scope, id) => {
        if (id !== "review-requested") throw Error("Unknown fixture event");
        return {
          id,
          kind: "external",
          actorId: "review-tracker",
          content: "A draft is ready for human review.",
          references: [reference],
          provenance: {
            source: "example.reviews",
            eventId: id,
            occurredAt: approval.createdAt,
          },
        };
      },
      context: async () => ({}),
      route: async () => [],
      reasoner: {
        propose: async ({ event }) => ({
          proposal: { kind: "respond", content: event.content },
          usage: { costMicros: 0, inputTokens: 0, outputTokens: 0 },
        }),
      },
      reservationMicros: { reason: 1, task: 1, direct: 1, review: 1 },
      execute: async () => {
        throw Error("This example has no tasks");
      },
      verify: async () => {
        throw Error("This example has no task results");
      },
      deliver: async (native, note) => {
        await bridge(native, note);
        await interruptions.afterEnqueue?.();
      },
    });

    return {
      planner,
      followup,
      drain: () => followup.drain(worker, [roomId]),
      async cancel() {
        const receipt = await followup.replace(operator, {
          subjectId: approval.id,
          subjectRevision: preparedRevision + 1,
          roomId,
          expectedRevision: null,
          operationId: "cancel-review-notice",
          activations: [],
        });
        subjectRevision = receipt.subjectRevision;
        return receipt;
      },
      async inspect() {
        const [note] = (await planner.get(scope)).notifications;
        if (!note) throw Error("Planner has not prepared a notice");
        const { items } = await followup.list(operator, [roomId]);
        const delivery = items.find(
          (item) => item.subjectId === approval.id && item.key === note.id,
        );
        return receiptView(note, delivery, delivery && reads.get(delivery.id));
      },
      /** Simulates an explicit open from the independently authenticated recipient inbox. */
      async confirmRead(
        /** @type {string} */ session,
        /** @type {string} */ id,
      ) {
        const principal = await access.authenticate(session);
        const delivery = await followup.read(operator, id);
        if (
          !principal ||
          !delivery ||
          delivery.action.kind !== "notice" ||
          principal.actorId !== delivery.action.notice.recipientId ||
          !(await access.isCurrent(principal, delivery))
        ) {
          throw Error("Read confirmation must come from the current recipient");
        }
        const acceptanceReference = destination.acceptance(id);
        if (!acceptanceReference) throw Error("No accepted notice to open");
        const proof = reads.get(id) ?? {
          acceptanceReference,
          reference: `opened:${id}:${principal.actorId}`,
        };
        reads.set(id, proof);
        return proof.reference;
      },
    };
  }

  const { planner } = startWorker();
  await planner.configure(scope, { mode: "execute", budgetLimitMicros: 10 });
  await planner.acceptEvent(scope, "review-requested");
  await planner.runOnce(scope);

  return {
    scope,
    worker,
    operator,
    reader,
    rooms,
    approval,
    destination,
    startWorker,
    advanceClock: (/** @type {number} */ ms) => {
      now += ms;
    },
  };
}
