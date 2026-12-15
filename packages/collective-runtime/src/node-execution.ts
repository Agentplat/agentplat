import type {
  PlanningAdaptiveRoleResultV1,
  PlanningFragmentRepositoryRecordV1,
  PlanningWorkExtensionV1,
} from "@agentplat/collective-planning/mesh";
import type {
  PlanFragmentV1,
  PlanningReducerStateV1,
} from "@agentplat/collective-planning";
import type { MeshWorkContractSourceV1 } from "@agentplat/collective-control/mesh";
import type {
  MeshAllocationInboundRuntimeState,
  MeshAssignmentFenceHeadProjection,
  MeshExecutionHeadProjection,
  MeshLeaseHeadProjection,
  MeshObjectiveProjection,
  MeshReceivedOfferProjection,
  MeshWorkItemProjection,
} from "@agentplat/mesh/coordination";
import type { MeshAuthorityCurrentBindingV1 } from "@agentplat/mesh/continuity";

import type {
  CollectivePeerNodeActionResolutionV1,
  CollectivePeerNodeAgentRegistrationV1,
  CollectivePeerNodeAssignmentConfirmationV1,
  CollectivePeerNodeExecuteOutcomeV1,
  CollectivePeerNodeExecutionReleaseV1,
  CollectivePeerNodeStoredStateV1,
} from "./node-contracts.js";
import { CollectivePeerRuntimeErrorV1 } from "./peer-errors.js";

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:@-]*$/u;

export interface DerivedExecutionAssignmentV1 {
  readonly source: MeshWorkContractSourceV1;
  readonly adaptiveRole: PlanningAdaptiveRoleResultV1;
  readonly agent: CollectivePeerNodeAgentRegistrationV1;
  readonly execution: MeshExecutionHeadProjection;
  readonly fenceHead: MeshAssignmentFenceHeadProjection;
  readonly offer: MeshReceivedOfferProjection;
  readonly fragment: PlanFragmentV1;
  readonly mapping: PlanningReducerStateV1["planView"]["workMappings"][number];
  readonly repositoryRecord: PlanningFragmentRepositoryRecordV1;
  readonly extension: PlanningWorkExtensionV1;
}

/** Selects the retained Mesh and planning evidence before consulting execution ports. */
export function selectExecutionAssignmentEvidence(
  current: CollectivePeerNodeStoredStateV1,
  peerId: string,
  workItemId: string,
  logicalTimeMs: number,
) {
  const mesh = current.runtime.mesh;
  const execution = Object.values(mesh.allocation.executionHeads).find(
    (candidate) =>
      candidate.workItemId === workItemId &&
      candidate.assigneePeerId === peerId &&
      candidate.phase === "active" &&
      candidate.leaseExpiresAtLogical > logicalTimeMs &&
      candidate.workDeadlineAt > logicalTimeMs,
  );
  if (!execution) return null;
  const fenceHead = Object.values(mesh.allocation.assignmentFenceHeads).find(
    (candidate) =>
      candidate.workItemId === execution.workItemId &&
      candidate.workItemRevision === execution.workItemRevision &&
      candidate.ownerPeerId === execution.ownerPeerId &&
      candidate.ownerEpoch === execution.ownerEpoch &&
      candidate.assignmentEpoch === execution.assignmentEpoch &&
      candidate.assignmentAuthorityId === execution.assignmentAuthorityId &&
      candidate.fencingToken === execution.fencingToken &&
      candidate.assigneePeerId === peerId &&
      candidate.phase === "active",
  );
  if (!fenceHead) return null;
  const award = mesh.allocation.receivedAwards[execution.awardId];
  const response = mesh.allocation.localAssignmentResponses[execution.awardId];
  const offer = award
    ? mesh.allocation.receivedOffers[award.offerId]
    : undefined;
  if (
    !award ||
    award.status !== "accepted" ||
    !response ||
    response.kind !== "work.accept" ||
    response.responseId !== execution.acceptanceId ||
    !offer
  )
    return null;
  const objective = historicalObjectiveProjection(
    mesh,
    execution.objectiveId,
    execution.objectiveRevision,
  );
  if (!objective || objective.expiresAt <= logicalTimeMs) return null;
  const planning = current.runtime.planning;
  const mapping = planning.planView.workMappings.find(
    (candidate) =>
      candidate.workItemId === workItemId &&
      candidate.workItemRevision === execution.workItemRevision,
  );
  const fragment = mapping
    ? planning.planView.fragments.find(
        (candidate) =>
          candidate.fragmentDigest === mapping.fragmentDigest &&
          candidate.status === "offered",
      )
    : undefined;
  if (!mapping || !fragment) return null;
  return {
    execution,
    fenceHead,
    response,
    offer,
    objective,
    mapping,
    fragment,
  };
}

export function sameExecutionAssignment(
  left: DerivedExecutionAssignmentV1,
  right: DerivedExecutionAssignmentV1,
): boolean {
  return (
    left.execution.executionScopeKey === right.execution.executionScopeKey &&
    left.execution.assignmentAuthorityId ===
      right.execution.assignmentAuthorityId &&
    left.execution.assignmentEpoch === right.execution.assignmentEpoch &&
    left.execution.fencingToken === right.execution.fencingToken &&
    left.execution.assigneePeerId === right.execution.assigneePeerId &&
    left.fragment.fragmentDigest === right.fragment.fragmentDigest &&
    left.agent.binding.agentId === right.agent.binding.agentId
  );
}

export function remoteWorkItem(
  objective: MeshObjectiveProjection,
  offer: MeshReceivedOfferProjection,
  execution: MeshExecutionHeadProjection,
): MeshWorkItemProjection {
  const payload = offer.envelope.payload;
  if (
    payload.objectiveId !== objective.objectiveId ||
    payload.objectiveDocumentId !== objective.objectiveDocumentId ||
    payload.objectiveRevision !== objective.objectiveRevision ||
    payload.workItemId !== execution.workItemId ||
    payload.workItemRevision !== execution.workItemRevision ||
    payload.ownerPeerId !== execution.ownerPeerId ||
    payload.ownerEpoch !== execution.ownerEpoch
  )
    throw new CollectivePeerRuntimeErrorV1(
      "STATE_CONFLICT",
      "received Work evidence does not match the active assignment",
    );
  return Object.freeze({
    objectiveId: payload.objectiveId,
    objectiveDocumentId: payload.objectiveDocumentId,
    objectiveRevision: payload.objectiveRevision,
    objectivePolicy: Object.freeze({
      objectiveId: objective.objectiveId,
      objectiveDocumentId: objective.objectiveDocumentId,
      objectiveRevision: objective.objectiveRevision,
      acceptedMessageId: objective.acceptedMessageId,
      acceptedAt: objective.acceptedAt,
      expiresAt: objective.expiresAt,
      permittedCapabilityKeys: Object.freeze([
        ...objective.permittedCapabilityKeys,
      ]),
      maximumBudgetUnits: objective.maximumBudgetUnits,
      acceptanceWindowMs: objective.acceptanceWindowMs,
      maximumLeaseDurationMs: objective.maximumLeaseDurationMs,
      recoveryGraceMs: objective.recoveryGraceMs,
      maximumLeaseRenewals: objective.maximumLeaseRenewals,
      recoveryWitnessPeerIds: Object.freeze([
        ...objective.recoveryWitnessPeerIds,
      ]),
      recoveryWitnessThreshold: objective.recoveryWitnessThreshold,
      validUntil: objective.validUntil,
    }),
    workItemId: payload.workItemId,
    workItemRevision: payload.workItemRevision,
    ownerPeerId: payload.ownerPeerId,
    ownerEpoch: 1,
    requiredCapabilityKeys: Object.freeze([...payload.requiredCapabilityKeys]),
    matchingAttributes: Object.freeze({ ...payload.matchingAttributes }),
    completionCriteria: Object.freeze([...payload.completionCriteria]),
    ...(payload.inputReference === undefined
      ? {}
      : { inputReference: payload.inputReference }),
    budgetReservationUnits: payload.budgetReservationUnits,
    workDeadline: payload.workDeadline,
    workDeadlineAt: offer.workDeadlineAt,
    offerAttempt: payload.offerAttempt,
    status: "ready",
    createdAt: offer.receivedAt,
    updatedAt: offer.receivedAt,
  });
}

export function normalizeAssignmentConfirmation(input: {
  readonly value: CollectivePeerNodeAssignmentConfirmationV1 | null;
  readonly execution: MeshExecutionHeadProjection;
  readonly lease: MeshLeaseHeadProjection;
  readonly response:
    | MeshAllocationInboundRuntimeState["allocation"]["localAssignmentResponses"][string]
    | undefined;
  readonly eligibleWitnessPeerIds: readonly string[];
  readonly recoveryWitnessThreshold: number;
  readonly logicalTimeMs: number;
}): CollectivePeerNodeAssignmentConfirmationV1 | null {
  const {
    value,
    execution,
    lease,
    response,
    eligibleWitnessPeerIds,
    recoveryWitnessThreshold,
    logicalTimeMs,
  } = input;
  if (!value || typeof value !== "object") return null;
  const witnessPeerIds = value.confirmedWitnessPeerIds;
  if (
    value.schemaVersion !== 1 ||
    !IDENTIFIER.test(value.confirmationId) ||
    value.ownerPeerId !== execution.ownerPeerId ||
    value.acceptanceId !== execution.acceptanceId ||
    value.assignmentAuthorityId !== execution.assignmentAuthorityId ||
    value.assignmentEpoch !== execution.assignmentEpoch ||
    value.fencingToken !== execution.fencingToken ||
    value.leaseRenewalId !== (lease.latestLeaseRenewalId ?? null) ||
    value.confirmedLeaseExpiresAt !== lease.currentLeaseExpiresAt ||
    !Array.isArray(witnessPeerIds) ||
    new Set(witnessPeerIds).size !== witnessPeerIds.length ||
    witnessPeerIds.length < recoveryWitnessThreshold ||
    witnessPeerIds.some(
      (peerId) =>
        typeof peerId !== "string" || !eligibleWitnessPeerIds.includes(peerId),
    ) ||
    !Number.isSafeInteger(value.confirmedAtLogicalMs) ||
    !response ||
    response.kind !== "work.accept" ||
    value.confirmedAtLogicalMs < response.preparedAt ||
    value.confirmedAtLogicalMs > logicalTimeMs ||
    logicalTimeMs >= lease.currentLeaseExpiresAtLogical
  )
    return null;
  return Object.freeze({
    ...value,
    confirmedWitnessPeerIds: Object.freeze([...witnessPeerIds].sort()),
  });
}

export function releaseForStep(
  state: CollectivePeerNodeStoredStateV1,
  workItemId: string,
  stepId: string,
): CollectivePeerNodeExecutionReleaseV1 | undefined {
  const currentFence = Object.values(
    state.runtime.mesh.allocation.assignmentFenceHeads,
  )
    .filter((candidate) => candidate.workItemId === workItemId)
    .sort((left, right) => right.assignmentEpoch - left.assignmentEpoch)[0];
  if (!currentFence) return undefined;
  return state.releases.find(
    (release) =>
      release.workItemId === workItemId &&
      release.stepId === stepId &&
      release.assignmentEpoch === currentFence.assignmentEpoch &&
      release.assignmentAuthorityId === currentFence.assignmentAuthorityId &&
      release.assignmentFencingToken === currentFence.fencingToken,
  );
}

export function withheldExecution(
  reasonCode: string,
  durableRevision: number,
): CollectivePeerNodeExecuteOutcomeV1 {
  return Object.freeze({
    status: "withheld",
    reasonCode: IDENTIFIER.test(reasonCode) ? reasonCode : "execution_withheld",
    durableRevision,
  });
}

export function normalizeActionResolution(
  value: CollectivePeerNodeActionResolutionV1,
  actionId: string,
  actionDigest: string,
  effectId: string,
): CollectivePeerNodeActionResolutionV1 {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).sort().join("\u0000") !==
      "actionDigest\u0000actionId\u0000effectId\u0000outcomeId\u0000reasonCode\u0000status" ||
    value.effectId !== effectId ||
    value.actionId !== actionId ||
    value.actionDigest !== actionDigest ||
    !["dispatched", "failed", "indeterminate"].includes(value.status) ||
    !IDENTIFIER.test(value.outcomeId) ||
    (value.reasonCode !== null && !IDENTIFIER.test(value.reasonCode)) ||
    (value.status === "dispatched" && value.reasonCode !== null) ||
    (value.status !== "dispatched" && value.reasonCode === null)
  )
    throw new TypeError("action gateway returned an invalid resolution");
  return Object.freeze({ ...value });
}

export function sameContinuityHead(
  left: MeshAuthorityCurrentBindingV1,
  right: MeshAuthorityCurrentBindingV1,
): boolean {
  return (
    left.scopeKey === right.scopeKey &&
    left.generation === right.generation &&
    left.headDigest === right.headDigest &&
    left.fencingToken === right.fencingToken &&
    left.holder.peerId === right.holder.peerId &&
    left.holder.instanceId === right.holder.instanceId &&
    left.holder.keyId === right.holder.keyId
  );
}

function historicalObjectiveProjection(
  mesh: MeshAllocationInboundRuntimeState,
  objectiveId: string,
  objectiveRevision: number,
): MeshObjectiveProjection | undefined {
  const key = JSON.stringify([objectiveId, objectiveRevision]);
  const current = mesh.objectives.objectives[objectiveId];
  const policy = mesh.objectives.objectivePolicies[key];
  const document = mesh.objectives.objectiveDocuments[key];
  if (!current || current.status !== "active" || !policy || !document)
    return undefined;
  const payload = document.envelope.payload;
  if (
    payload.type !== "objective.announce" &&
    payload.type !== "objective.revise"
  )
    return undefined;
  return Object.freeze({
    objectiveId: payload.objectiveId,
    objectiveDocumentId: payload.objectiveDocumentId,
    objectiveRevision: payload.objectiveRevision,
    issuerPeerId: payload.issuerPeerId,
    issuerKeyId: document.envelope.proof.keyId,
    ...(payload.summary === undefined
      ? { contentReference: payload.contentReference }
      : { summary: payload.summary }),
    successCriteria: Object.freeze([...payload.successCriteria]),
    permittedCapabilityKeys: Object.freeze([
      ...payload.permittedCapabilityKeys,
    ]),
    maximumWorkItems: payload.maximumWorkItems,
    maximumConcurrentAssignments: payload.maximumConcurrentAssignments,
    maximumBudgetUnits: policy.maximumBudgetUnits,
    bidWindowMs: payload.bidWindowMs,
    acceptanceWindowMs: policy.acceptanceWindowMs,
    maximumLeaseDurationMs: policy.maximumLeaseDurationMs,
    recoveryGraceMs: policy.recoveryGraceMs,
    maximumLeaseRenewals: policy.maximumLeaseRenewals,
    recoveryWitnessPeerIds: Object.freeze([...policy.recoveryWitnessPeerIds]),
    recoveryWitnessThreshold: policy.recoveryWitnessThreshold,
    ...(payload.authorizedObserverPeerIds === undefined
      ? {}
      : {
          authorizedObserverPeerIds: Object.freeze([
            ...payload.authorizedObserverPeerIds,
          ]),
        }),
    validFrom: payload.validFrom,
    validUntil: policy.validUntil,
    validityVerifiedAt: document.validityVerifiedAt,
    acceptedMessageId: policy.acceptedMessageId,
    acceptedAt: policy.acceptedAt,
    expiresAt: policy.expiresAt,
    workItemCount: current.workItemCount,
    reservedBudgetUnits: current.reservedBudgetUnits,
    committedBudgetUnits: current.committedBudgetUnits,
    status: "active" as const,
  });
}
