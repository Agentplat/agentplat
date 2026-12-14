import type {
  MorphogenesisScopeV1,
  MorphogenesisOrganizationalOwnerHandoffV7,
} from "@agentplat/collective-runtime/morphogenesis";
import { computeMeshDurableValueDigest } from "@agentplat/mesh/durability";
import type { CreateArtifactInput, Room } from "@agentplat/rooms";
import type { MorphogenesisAuthenticatedMeshReceiptV1 } from "./morphogenesis.js";
import {
  assertAdvancedRoomScope,
  fail,
  freeze,
  strategyRoomArtifact,
} from "./morphogenesis-projection-helpers.js";

export interface MorphogenesisOrganizationalMeshProjectionV7 {
  readonly schemaVersion: 7;
  readonly kind: "morphogenesis.organizational-owner-handoff";
  readonly tenantId: string;
  readonly meshId: string;
  readonly missionId: string;
  readonly objectiveId: string;
  readonly morphologyId: string;
  readonly handoffDigest: `sha256:${string}`;
  readonly planDigest: `sha256:${string}`;
  readonly stepDigest: `sha256:${string}`;
  readonly owner: string;
  readonly sourceEpoch: number;
  readonly successorEpoch: number;
  readonly membershipGranted: false;
  readonly workGranted: false;
  readonly actionAuthorityGranted: false;
  readonly expiresAtLogicalMs: number;
  readonly unsigned: true;
  readonly projectionDigest: `sha256:${string}`;
}
export class MorphogenesisOrganizationalMeshPublisherV7 {
  constructor(
    readonly transport: {
      send(
        projection: MorphogenesisOrganizationalMeshProjectionV7,
      ): Promise<MorphogenesisAuthenticatedMeshReceiptV1>;
      verify(input: {
        readonly projection: MorphogenesisOrganizationalMeshProjectionV7;
        readonly receipt: MorphogenesisAuthenticatedMeshReceiptV1;
      }): Promise<boolean>;
    },
  ) {}
  async publish(projection: MorphogenesisOrganizationalMeshProjectionV7) {
    if (
      !projection.unsigned ||
      projection.membershipGranted ||
      projection.workGranted ||
      projection.actionAuthorityGranted
    )
      fail("organizational Mesh projection grants authority");
    const receipt = await this.transport.send(projection);
    if (
      receipt.projectionDigest !== projection.projectionDigest ||
      !(await this.transport.verify({ projection, receipt }))
    )
      fail("organizational Mesh delivery invalid");
    return freeze(receipt);
  }
}

export function projectMorphogenesisOrganizationalHandoffToRoomArtifactV7(input: {
  readonly room: Room;
  readonly scope: MorphogenesisScopeV1;
  readonly handoff: MorphogenesisOrganizationalOwnerHandoffV7;
  readonly createdBy?: string;
}) {
  assertAdvancedRoomScope(input.room, input.scope);
  return strategyRoomArtifact(
    input.room,
    `morphogenesis-organizational-handoff:${input.handoff.handoffId}`,
    "agent-morphogenesis-organizational-handoff",
    "Morphogenesis organizational owner handoff",
    input.handoff.handoffDigest,
    input.handoff as unknown as CreateArtifactInput["content"],
    input.createdBy,
  );
}
export async function projectMorphogenesisOrganizationalHandoffToMeshV7(input: {
  readonly scope: MorphogenesisScopeV1;
  readonly handoff: MorphogenesisOrganizationalOwnerHandoffV7;
}) {
  if (!input.scope.meshId) fail("organizational Mesh scope unavailable");
  const handoff = input.handoff;
  const body = freeze({
    schemaVersion: 7 as const,
    kind: "morphogenesis.organizational-owner-handoff" as const,
    tenantId: input.scope.tenantId,
    meshId: input.scope.meshId,
    missionId: input.scope.missionId,
    objectiveId: input.scope.objectiveId,
    morphologyId: input.scope.morphologyId,
    handoffDigest: handoff.handoffDigest,
    planDigest: handoff.planDigest,
    stepDigest: handoff.stepDigest,
    owner: handoff.owner,
    sourceEpoch: handoff.sourceEpoch,
    successorEpoch: handoff.successorEpoch,
    membershipGranted: false as const,
    workGranted: false as const,
    actionAuthorityGranted: false as const,
    expiresAtLogicalMs: handoff.expiresAtLogicalMs,
    unsigned: true as const,
  });
  return freeze({
    ...body,
    projectionDigest: (await computeMeshDurableValueDigest(
      body as never,
    )) as `sha256:${string}`,
  });
}
