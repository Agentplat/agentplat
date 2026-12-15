/** @typedef {import('@agentplat/rooms').ScheduledDeliveryV1} Delivery */
/** @typedef {import('@agentplat/rooms').RoomPlannerState['notifications'][number]} PlannerNotice */
/** @typedef {{ acceptanceReference: string, reference: string }} ReadProof */
/** @typedef {Parameters<import('@agentplat/rooms').ScheduledFollowupServiceV1<string>['reconcile']>[2]} Reconciliation */

// The synthetic destination retains its own evidence across worker reconstruction.
export function createDestination() {
  /** @type {Map<string, string>} */
  const accepted = new Map();
  /** @type {Set<string>} */
  const refusals = new Set();
  let submissions = 0;

  return {
    get submissions() {
      return submissions;
    },
    /** @param {string} idempotencyKey */
    accept(idempotencyKey) {
      submissions++;
      const reference =
        accepted.get(idempotencyKey) ?? `accepted:${idempotencyKey}`;
      accepted.set(idempotencyKey, reference);
      return { receiptReference: reference };
    },
    /** @param {string} id */
    acceptance(id) {
      return accepted.get(id);
    },
    /** @param {Delivery} delivery */
    refuse(delivery) {
      if (!delivery.claim) throw Error("A refusal must identify the attempt");
      refusals.add(`refused:${delivery.id}:${delivery.claim.token}`);
    },
    /** @param {Delivery} delivery @returns {Reconciliation | undefined} */
    reconciliation(delivery) {
      if (delivery.status !== "uncertain") return;
      const receiptReference = accepted.get(delivery.id);
      const operation = {
        operationId: `resolve:${delivery.id}:${delivery.revision}`,
        expectedRevision: delivery.revision,
      };
      if (receiptReference) {
        return {
          ...operation,
          proofRefs: [receiptReference],
          outcome: { kind: "delivered", receiptReference },
        };
      }
      // An explicit pre-acceptance refusal is scoped to this claim. A lookup miss is inconclusive.
      const refusal = `refused:${delivery.id}:${delivery.claim?.token}`;
      if (refusals.has(refusal)) {
        return {
          ...operation,
          proofRefs: [refusal],
          outcome: { kind: "not_sent" },
        };
      }
    },
  };
}

const stages = {
  pending: "queued",
  delivering: "sending",
  uncertain: "uncertain",
  canceled: "canceled",
};

/**
 * @param {PlannerNotice} note
 * @param {Delivery | undefined} delivery
 * @param {ReadProof | undefined} proof A verified open for this delivery from the recipient's separate channel.
 */
export function receiptView(note, delivery, proof) {
  const identity = { noticeId: note.id };
  if (!delivery) {
    return { ...identity, stage: note.delivered ? "uncertain" : "prepared" };
  }
  const queued = { ...identity, deliveryId: delivery.id };
  if (delivery.status !== "delivered") {
    return { ...queued, stage: stages[delivery.status] };
  }
  const acceptanceReference = delivery.receiptReference;
  if (!acceptanceReference) return { ...queued, stage: "uncertain" };
  if (proof?.acceptanceReference === acceptanceReference) {
    return {
      ...queued,
      stage: "read",
      acceptanceReference,
      readReference: proof.reference,
    };
  }
  return { ...queued, stage: "accepted", acceptanceReference };
}
