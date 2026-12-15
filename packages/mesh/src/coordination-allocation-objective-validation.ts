import type { MeshAllocationState } from "./coordination-allocation-contracts.js";
import type { MeshObjectiveWorkState } from "./coordination-objective-work-contracts.js";
import { compareAllocationTimestamps } from "./coordination-allocation-validation.js";
import { logicalDeadline } from "./coordination-objective-work-time.js";

/** Checks retained assignee evidence against the Objective revision that governed it. */
export function validateAssigneeObjectiveRelations(
  objectives: MeshObjectiveWorkState,
  allocation: MeshAllocationState,
): void {
  const assignmentScopes = new Map<string, string>();
  for (const offer of Object.values(allocation.receivedOffers)) {
    const payload = offer.envelope.payload;
    const key = JSON.stringify([
      payload.objectiveId,
      payload.objectiveRevision,
    ]);
    const document = objectives.objectiveDocuments[key];
    const policy = objectives.objectivePolicies[key];
    const signedBidWindow = logicalDeadline(
      payload.bidDeadline,
      offer.envelope.sentAt,
      0,
    );
    if (
      !document ||
      !policy ||
      document.envelope.payload.objectiveDocumentId !==
        payload.objectiveDocumentId ||
      policy.objectiveDocumentId !== payload.objectiveDocumentId ||
      offer.receivedAt >= policy.expiresAt ||
      compareAllocationTimestamps(
        offer.validityVerifiedAt,
        policy.validUntil,
      ) >= 0 ||
      !signedBidWindow ||
      signedBidWindow > document.envelope.payload.bidWindowMs ||
      offer.workDeadlineAt > policy.expiresAt ||
      compareAllocationTimestamps(payload.workDeadline, policy.validUntil) >
        0 ||
      payload.budgetReservationUnits > policy.maximumBudgetUnits ||
      payload.requiredCapabilityKeys.some(
        (capabilityKey) =>
          !policy.permittedCapabilityKeys.includes(capabilityKey),
      )
    )
      throw new TypeError("Mesh received offer Objective binding is invalid");
  }
  for (const bid of Object.values(allocation.localBids)) {
    const offer = allocation.receivedOffers[bid.offerId];
    if (
      !offer ||
      compareAllocationTimestamps(
        bid.validityVerifiedAt,
        offer.envelope.payload.bidDeadline,
      ) >= 0
    )
      throw new TypeError("Mesh local bid Objective binding is invalid");
  }
  for (const award of Object.values(allocation.receivedAwards)) {
    const payload = award.envelope.payload;
    const bid = allocation.localBids[award.bidId];
    const key = JSON.stringify([
      payload.objectiveId,
      payload.objectiveRevision,
    ]);
    const document = objectives.objectiveDocuments[key];
    const policy = objectives.objectivePolicies[key];
    const signedAcceptanceDuration = logicalDeadline(
      payload.acceptanceDeadline,
      award.envelope.sentAt,
      0,
    );
    const signedLeaseDuration = logicalDeadline(
      payload.leaseExpiresAt,
      payload.leaseStartsAt,
      0,
    );
    const assignmentScope = JSON.stringify([
      payload.objectiveId,
      payload.workItemId,
      payload.workItemRevision,
      payload.assignmentEpoch,
    ]);
    const existingAwardId = assignmentScopes.get(assignmentScope);
    if (
      !bid ||
      !document ||
      !policy ||
      document.envelope.payload.objectiveDocumentId !==
        payload.objectiveDocumentId ||
      policy.objectiveDocumentId !== payload.objectiveDocumentId ||
      award.receivedAt >= policy.expiresAt ||
      compareAllocationTimestamps(
        award.validityVerifiedAt,
        policy.validUntil,
      ) >= 0 ||
      (payload.authorityKind === "award" &&
        (award.receivedAt >= bid.bidExpiresAtLogical ||
          compareAllocationTimestamps(
            award.validityVerifiedAt,
            bid.bidExpiresAt,
          ) >= 0)) ||
      !signedAcceptanceDuration ||
      signedAcceptanceDuration > document.envelope.payload.acceptanceWindowMs ||
      !signedLeaseDuration ||
      signedLeaseDuration > document.envelope.payload.maximumLeaseDurationMs ||
      award.acceptanceDeadlineAt > policy.expiresAt ||
      award.leaseExpiresAtLogical > policy.expiresAt ||
      compareAllocationTimestamps(payload.leaseExpiresAt, policy.validUntil) >
        0 ||
      (["awaiting_response", "accepted"].includes(award.status) &&
        existingAwardId !== undefined &&
        existingAwardId !== award.awardId)
    )
      throw new TypeError("Mesh received award Objective binding is invalid");
    if (["awaiting_response", "accepted"].includes(award.status))
      assignmentScopes.set(assignmentScope, award.awardId);
  }
}
