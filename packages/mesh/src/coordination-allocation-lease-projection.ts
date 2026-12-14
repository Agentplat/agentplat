import type {
  MeshAllocationState,
  MeshAssignmentFenceHeadProjection,
  MeshExecutionHeadProjection,
  MeshLeaseHeadProjection,
} from "./coordination-allocation-contracts.js";
import { sha256Base64Url } from "./sha256.js";

const utf8Encoder = new TextEncoder();

export function collectInitialLeaseHeads(
  allocation: MeshAllocationState,
): readonly (readonly [string, MeshLeaseHeadProjection])[] {
  const candidates = new Map<string, MeshLeaseHeadProjection>();
  for (const award of Object.values(allocation.localAwards)) {
    const response = allocation.assignmentResponses[award.awardId];
    if (award.status !== "accepted" || response?.kind !== "work.accept")
      continue;
    const scope = executionScopeKey({
      objectiveId: award.objectiveId,
      objectiveRevision: award.objectiveRevision,
      workItemId: award.work.workItemId,
      workItemRevision: award.work.workItemRevision,
      ownerPeerId: award.work.ownerPeerId,
      ownerEpoch: award.work.ownerEpoch,
      awardId: award.awardId,
      assignmentEpoch: award.assignmentEpoch,
    });
    candidates.set(
      scope,
      initialLeaseHead(
        scope,
        {
          objectiveId: award.objectiveId,
          objectiveDocumentId: award.objectiveDocumentId,
          objectiveRevision: award.objectiveRevision,
          workItemId: award.work.workItemId,
          workItemRevision: award.work.workItemRevision,
          ownerPeerId: award.work.ownerPeerId,
          ownerEpoch: award.work.ownerEpoch,
          assigneePeerId: award.assigneePeerId,
          awardId: award.awardId,
          assignmentEpoch: award.assignmentEpoch,
          assignmentAuthorityId: award.assignmentAuthorityId,
          fencingToken: award.fencingToken,
          acceptanceId: response.responseId,
          acceptanceMessageId: response.envelope.messageId,
          leaseExpiresAt: award.leaseExpiresAt,
          leaseExpiresAtLogical: award.leaseExpiresAtLogical,
          workDeadline: award.workDeadline,
          workDeadlineAt: award.work.workDeadlineAt,
        },
        allocation,
      ),
    );
  }
  for (const authority of Object.values(allocation.assigneeAuthorities)) {
    const response = allocation.localAssignmentResponses[authority.awardId];
    if (response?.kind !== "work.accept") continue;
    const scope = executionScopeKey(authority);
    const candidate = initialLeaseHead(
      scope,
      {
        ...authority,
        acceptanceMessageId: response.envelope.messageId,
      },
      allocation,
    );
    const existing = candidates.get(scope);
    if (
      existing !== undefined &&
      JSON.stringify(existing) !== JSON.stringify(candidate)
    )
      throw new TypeError("Mesh initial lease authority is ambiguous");
    candidates.set(scope, candidate);
  }
  return Object.freeze([...candidates]);
}

export function collectAssignmentFenceHeads(
  leaseHeads: Readonly<Record<string, MeshLeaseHeadProjection>>,
  existing: Readonly<
    Record<string, MeshAssignmentFenceHeadProjection>
  > = Object.create(null),
): readonly (readonly [string, MeshAssignmentFenceHeadProjection])[] {
  const candidates = new Map<string, MeshAssignmentFenceHeadProjection>();
  for (const leaseHead of Object.values(leaseHeads)) {
    const key = meshAssignmentFenceKey(leaseHead);
    if (existing[key] !== undefined) continue;
    if (candidates.has(key))
      throw new TypeError(
        "Mesh assignment fence migration has a stable scope collision",
      );
    candidates.set(
      key,
      Object.freeze({
        assignmentFenceKey: key,
        objectiveId: leaseHead.objectiveId,
        objectiveRevision: leaseHead.objectiveRevision,
        workItemId: leaseHead.workItemId,
        workItemRevision: leaseHead.workItemRevision,
        ownerPeerId: leaseHead.ownerPeerId,
        ownerEpoch: leaseHead.ownerEpoch,
        assignmentEpoch: leaseHead.assignmentEpoch,
        assignmentAuthorityId: leaseHead.assignmentAuthorityId,
        fencingToken: leaseHead.fencingToken,
        assigneePeerId: leaseHead.assigneePeerId,
        activeAwardId: leaseHead.awardId,
        phase:
          leaseHead.status === "active"
            ? "active"
            : leaseHead.status === "expired"
              ? "expired"
              : "terminal",
      }),
    );
  }
  return Object.freeze([...candidates]);
}

function initialLeaseHead(
  scope: string,
  authority: Readonly<{
    objectiveId: string;
    objectiveDocumentId: string;
    objectiveRevision: number;
    workItemId: string;
    workItemRevision: number;
    ownerPeerId: string;
    ownerEpoch: number;
    assigneePeerId: string;
    awardId: string;
    assignmentEpoch: number;
    assignmentAuthorityId: string;
    fencingToken: string;
    acceptanceId: string;
    acceptanceMessageId: string;
    leaseExpiresAt: string;
    leaseExpiresAtLogical: number;
    workDeadline: string;
    workDeadlineAt: number;
  }>,
  allocation: MeshAllocationState,
): MeshLeaseHeadProjection {
  const execution = allocation.executionHeads[scope];
  const terminal = execution !== undefined && execution.phase !== "active";
  const expired =
    !terminal && allocation.lastLogicalTime >= authority.leaseExpiresAtLogical;
  const status = terminal ? "terminal" : expired ? "expired" : "active";
  const timerId = leaseExpiryTimerId(scope);
  return Object.freeze({
    executionScopeKey: scope,
    objectiveId: authority.objectiveId,
    objectiveDocumentId: authority.objectiveDocumentId,
    objectiveRevision: authority.objectiveRevision,
    workItemId: authority.workItemId,
    workItemRevision: authority.workItemRevision,
    ownerPeerId: authority.ownerPeerId,
    ownerEpoch: authority.ownerEpoch,
    assigneePeerId: authority.assigneePeerId,
    awardId: authority.awardId,
    assignmentEpoch: authority.assignmentEpoch,
    assignmentAuthorityId: authority.assignmentAuthorityId,
    fencingToken: authority.fencingToken,
    acceptanceId: authority.acceptanceId,
    acceptanceMessageId: authority.acceptanceMessageId,
    originalLeaseExpiresAt: authority.leaseExpiresAt,
    originalLeaseExpiresAtLogical: authority.leaseExpiresAtLogical,
    workDeadline: authority.workDeadline,
    workDeadlineAt: authority.workDeadlineAt,
    leaseRenewalSequence: 0,
    currentLeaseExpiresAt: authority.leaseExpiresAt,
    currentLeaseExpiresAtLogical: authority.leaseExpiresAtLogical,
    status,
    ...(status === "active"
      ? { expiryTimerId: timerId, expiryTimerGeneration: 1 }
      : {}),
  });
}

function leaseExpiryTimerId(scope: string): string {
  return `lease.expiry:${sha256Base64Url(utf8Encoder.encode(scope))}`;
}

export function executionScopeKey(
  authority: Pick<
    MeshExecutionHeadProjection,
    | "objectiveId"
    | "objectiveRevision"
    | "workItemId"
    | "workItemRevision"
    | "ownerPeerId"
    | "ownerEpoch"
    | "awardId"
    | "assignmentEpoch"
  >,
): string {
  return JSON.stringify([
    authority.objectiveId,
    authority.objectiveRevision,
    authority.workItemId,
    authority.workItemRevision,
    authority.ownerPeerId,
    authority.ownerEpoch,
    authority.awardId,
    authority.assignmentEpoch,
  ]);
}

/** Canonical assignment scope used for epoch fencing across awards. */
export function meshAssignmentFenceKey(
  authority: Pick<
    MeshAssignmentFenceHeadProjection,
    | "objectiveId"
    | "objectiveRevision"
    | "workItemId"
    | "workItemRevision"
    | "ownerPeerId"
    | "ownerEpoch"
  >,
): string {
  return JSON.stringify([
    authority.objectiveId,
    authority.objectiveRevision,
    authority.workItemId,
    authority.workItemRevision,
    authority.ownerPeerId,
    authority.ownerEpoch,
  ]);
}
