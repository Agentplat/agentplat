import assert from "node:assert/strict";
import test from "node:test";
import { digestPlanningJsonV1 } from "@agentplat/collective-planning";
import {
  MorphogenesisConstitutionalMeshPublisherV8,
  MorphogenesisOrganizationalMeshPublisherV7,
  projectMorphogenesisConstitutionalAuthorizationToMeshV8,
  projectMorphogenesisConstitutionalAuthorizationToRoomArtifactV8,
  projectMorphogenesisOrganizationalHandoffToMeshV7,
  projectMorphogenesisOrganizationalHandoffToRoomArtifactV7,
} from "@agentplat/rooms-mesh/morphogenesis";

const sha = (value) =>
  digestPlanningJsonV1("morphogenesis-strategy-context-v3", { value });
const scope = {
  tenantId: "tenant:test",
  roomId: "room:test",
  meshId: "mesh:test",
  missionId: "mission:test",
  objectiveId: "objective:test",
  morphologyId: "morphology:test",
};
const room = { tenantId: scope.tenantId, id: scope.roomId, status: "active" };
const handoff = {
  schemaVersion: 7,
  handoffId: "handoff:test",
  planDigest: sha("plan"),
  stepDigest: sha("step"),
  owner: "dynamic_topology",
  authorizationDigest: sha("governance-authorization"),
  sourceEpoch: 1,
  successorEpoch: 2,
  artifactDigest: sha("artifact"),
  membershipGranted: false,
  workGranted: false,
  actionAuthorityGranted: false,
  createdAtLogicalMs: 20,
  expiresAtLogicalMs: 40,
};
handoff.handoffDigest = digestPlanningJsonV1(
  "morphogenesis-organizational-owner-handoff-v7",
  handoff,
);
const authorization = {
  schemaVersion: 8,
  authorizationId: "authorization:test",
  amendmentDigest: sha("amendment"),
  successorConstitutionDigest: sha("successor"),
  successorConstitutionalEpoch: 2,
  longitudinalProofDigest: sha("longitudinal-proof"),
  modelCheckingReceiptDigest: sha("model-checking"),
  reviewDigests: [sha("review")],
  reviewerIds: ["person:reviewer"],
  independenceGroupIds: ["group:review"],
  policyDigest: sha("policy"),
  authorizedAtLogicalMs: 20,
  expiresAtLogicalMs: 40,
  operationalAuthorityGranted: false,
};
authorization.authorizationDigest = digestPlanningJsonV1(
  "morphogenesis-constitutional-authorization-v8",
  authorization,
);

for (const fixture of [
  {
    version: 7,
    source: { handoff },
    subjectDigest: handoff.handoffDigest,
    artifactId: "morphogenesis-organizational-handoff:handoff:test",
    projectRoom: projectMorphogenesisOrganizationalHandoffToRoomArtifactV7,
    projectMesh: projectMorphogenesisOrganizationalHandoffToMeshV7,
    Publisher: MorphogenesisOrganizationalMeshPublisherV7,
    projectionDigest: "sha256:5npgKRIp2RvkeHNqGXETpf2gb0ZcbbiLQi2R1lUVMzE",
    authorityFields: [
      "membershipGranted",
      "workGranted",
      "actionAuthorityGranted",
    ],
  },
  {
    version: 8,
    source: { authorization },
    subjectDigest: authorization.authorizationDigest,
    artifactId: "morphogenesis-constitutional-authorization:authorization:test",
    projectRoom:
      projectMorphogenesisConstitutionalAuthorizationToRoomArtifactV8,
    projectMesh: projectMorphogenesisConstitutionalAuthorizationToMeshV8,
    Publisher: MorphogenesisConstitutionalMeshPublisherV8,
    projectionDigest: "sha256:1sl1XAWObMDnAwwkunWH2eQJLb9Ruec_J8o0Yt5rzxI",
    authorityFields: ["operationalAuthorityGranted"],
  },
]) {
  test(`V${fixture.version} Room and Mesh projections preserve advisory content and delivery receipts`, async () => {
    const {
      version,
      source,
      projectRoom,
      projectMesh,
      Publisher,
      authorityFields,
    } = fixture;
    const roomInput = { ...source, scope, room, createdBy: "person:author" };
    const artifact = projectRoom(roomInput);
    assert.equal(artifact.idempotencyKey, fixture.artifactId);
    assert.deepEqual(artifact.input.metadata, {
      morphogenesisStrategySchemaVersion: version,
      subjectDigest: fixture.subjectDigest,
      advisoryOnly: true,
    });
    assert.deepEqual(artifact.input.content, Object.values(source)[0]);
    assert.deepEqual(artifact.input.risks, ["authority-remains-external"]);
    assert.throws(
      () =>
        projectRoom({
          ...roomInput,
          room: { ...room, tenantId: "tenant:other" },
        }),
      /requires an active matching Room/,
    );
    await assert.rejects(
      projectMesh({ ...source, scope: { ...scope, meshId: null } }),
      /scope unavailable/,
    );
    const mesh = await projectMesh({ ...source, scope });
    assert.equal(mesh.projectionDigest, fixture.projectionDigest);
    assert.equal(mesh.unsigned, true);
    for (const field of authorityFields) assert.equal(mesh[field], false);

    const receipt = {
      schemaVersion: 1,
      projectionDigest: mesh.projectionDigest,
      senderPeerId: "peer:test",
      senderInstanceId: "instance:test",
      membershipConfigurationDigest: sha("mesh-membership"),
      membershipEpoch: 1,
      envelopeDigest: sha("envelope"),
      sentAtLogicalMs: 25,
    };
    let sent = 0;
    let verified = 0;
    let response = { ...receipt, projectionDigest: sha("unrelated") };
    let authenticated = false;
    const publisher = new Publisher({
      async send(projection) {
        assert.equal(projection, mesh);
        sent += 1;
        return response;
      },
      async verify(input) {
        assert.deepEqual(input, { projection: mesh, receipt });
        verified += 1;
        return authenticated;
      },
    });
    for (const field of authorityFields)
      await assert.rejects(
        publisher.publish({ ...mesh, [field]: true }),
        /grants authority/,
      );
    await assert.rejects(
      publisher.publish({ ...mesh, unsigned: false }),
      /grants authority/,
    );
    assert.equal(sent, 0);
    await assert.rejects(publisher.publish(mesh), /delivery invalid/);
    assert.equal(verified, 0);
    response = receipt;
    await assert.rejects(publisher.publish(mesh), /delivery invalid/);
    authenticated = true;
    const delivered = await publisher.publish(mesh);
    assert.equal(delivered, receipt);
    assert.equal(Object.isFrozen(delivered), true);
    assert.equal(sent, 3);
    assert.equal(verified, 2);
  });
}
