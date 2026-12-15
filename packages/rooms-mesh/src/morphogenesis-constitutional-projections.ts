import type {
  MorphogenesisScopeV1,
  MorphogenesisConstitutionalAuthorizationV8,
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

export interface MorphogenesisConstitutionalMeshProjectionV8 {
  readonly schemaVersion: 8;
  readonly kind: "morphogenesis.constitutional-authorization";
  readonly tenantId: string;
  readonly meshId: string;
  readonly missionId: string;
  readonly objectiveId: string;
  readonly morphologyId: string;
  readonly authorizationDigest: `sha256:${string}`;
  readonly amendmentDigest: `sha256:${string}`;
  readonly successorConstitutionDigest: `sha256:${string}`;
  readonly successorConstitutionalEpoch: number;
  readonly operationalAuthorityGranted: false;
  readonly expiresAtLogicalMs: number;
  readonly unsigned: true;
  readonly projectionDigest: `sha256:${string}`;
}
export class MorphogenesisConstitutionalMeshPublisherV8 {
  constructor(
    readonly transport: {
      send(
        projection: MorphogenesisConstitutionalMeshProjectionV8,
      ): Promise<MorphogenesisAuthenticatedMeshReceiptV1>;
      verify(input: {
        readonly projection: MorphogenesisConstitutionalMeshProjectionV8;
        readonly receipt: MorphogenesisAuthenticatedMeshReceiptV1;
      }): Promise<boolean>;
    },
  ) {}
  async publish(projection: MorphogenesisConstitutionalMeshProjectionV8) {
    if (!projection.unsigned || projection.operationalAuthorityGranted)
      fail("constitutional Mesh projection grants authority");
    const receipt = await this.transport.send(projection);
    if (
      receipt.projectionDigest !== projection.projectionDigest ||
      !(await this.transport.verify({ projection, receipt }))
    )
      fail("constitutional Mesh delivery invalid");
    return freeze(receipt);
  }
}

export function projectMorphogenesisConstitutionalAuthorizationToRoomArtifactV8(input: {
  readonly room: Room;
  readonly scope: MorphogenesisScopeV1;
  readonly authorization: MorphogenesisConstitutionalAuthorizationV8;
  readonly createdBy?: string;
}) {
  assertAdvancedRoomScope(input.room, input.scope);
  const authorization = input.authorization;
  return strategyRoomArtifact(
    input.room,
    `morphogenesis-constitutional-authorization:${authorization.authorizationId}`,
    "agent-morphogenesis-constitutional-authorization",
    "Morphogenesis constitutional authorization",
    authorization.authorizationDigest,
    authorization as unknown as CreateArtifactInput["content"],
    input.createdBy,
  );
}
export async function projectMorphogenesisConstitutionalAuthorizationToMeshV8(input: {
  readonly scope: MorphogenesisScopeV1;
  readonly authorization: MorphogenesisConstitutionalAuthorizationV8;
}) {
  if (!input.scope.meshId) fail("constitutional Mesh scope unavailable");
  const authorization = input.authorization;
  const body = freeze({
    schemaVersion: 8 as const,
    kind: "morphogenesis.constitutional-authorization" as const,
    tenantId: input.scope.tenantId,
    meshId: input.scope.meshId,
    missionId: input.scope.missionId,
    objectiveId: input.scope.objectiveId,
    morphologyId: input.scope.morphologyId,
    authorizationDigest: authorization.authorizationDigest,
    amendmentDigest: authorization.amendmentDigest,
    successorConstitutionDigest: authorization.successorConstitutionDigest,
    successorConstitutionalEpoch: authorization.successorConstitutionalEpoch,
    operationalAuthorityGranted: false as const,
    expiresAtLogicalMs: authorization.expiresAtLogicalMs,
    unsigned: true as const,
  });
  return freeze({
    ...body,
    projectionDigest: (await computeMeshDurableValueDigest(
      body as never,
    )) as `sha256:${string}`,
  });
}
