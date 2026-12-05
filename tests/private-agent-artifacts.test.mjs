import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  ArtifactService,
  bindPrivateAgentArtifacts,
  InMemoryArtifactStore,
} from "@agentplat/artifacts";

const scope = { tenantId: "tenant-a", actorId: "person-a", agentId: "agent-a" };
const artifact = {
  name: "export.csv",
  format: "csv",
  content: "delivery,window\n42,14:00\n",
};
const bad = { code: "forbidden" };

test("private agent artifacts isolate owners, agents and tenants", async () => {
  const service = new ArtifactService({ store: new InMemoryArtifactStore() });
  const first = bindPrivateAgentArtifacts(service, scope);
  const ref = await first.create(artifact);
  assert.equal(
    (await first.read(ref.id, ref.revision)).revision.content,
    artifact.content,
  );
  const same = bindPrivateAgentArtifacts(service, scope);
  assert.equal((await same.read(ref.id)).artifact.id, ref.id);
  await assert.rejects(
    bindPrivateAgentArtifacts(service, { ...scope, actorId: "person-b" }).read(
      ref.id,
    ),
    bad,
  );
  await assert.rejects(
    bindPrivateAgentArtifacts(service, { ...scope, agentId: "agent-b" }).read(
      ref.id,
    ),
    bad,
  );
  await assert.rejects(
    bindPrivateAgentArtifacts(service, { ...scope, tenantId: "tenant-b" }).read(
      ref.id,
    ),
    { code: "not_found" },
  );
});

test("an existing reserved owner namespace keeps old references private and readable", async () => {
  const service = new ArtifactService({ store: new InMemoryArtifactStore() });
  const ownerNamespace = "product-private";
  const hash = createHash("sha256")
    .update(JSON.stringify([scope.actorId, scope.agentId]))
    .digest("hex");
  const old = await service.create(
    {
      tenantId: scope.tenantId,
      actor: { actorId: `${ownerNamespace}:${hash}`, actorType: "machine" },
    },
    artifact,
  );
  const workspace = bindPrivateAgentArtifacts(service, scope, {
    ownerNamespace,
  });
  assert.equal(
    (await workspace.read(old.id, 1)).revision.content,
    artifact.content,
  );
  await assert.rejects(
    bindPrivateAgentArtifacts(service, scope).read(old.id),
    bad,
  );
});

test("room access cannot widen a private binding", async () => {
  const service = new ArtifactService({
    store: new InMemoryArtifactStore(),
    roomAccess: async () => true,
  });
  const workspace = bindPrivateAgentArtifacts(service, scope);
  const first = await workspace.create({ ...artifact, roomId: "room-a" });
  const { artifact: stored } = await workspace.read(first.id);
  assert.equal(stored.links.roomId, undefined);
  const linked = await service.create(
    {
      tenantId: scope.tenantId,
      actor: { actorId: stored.ownerId, actorType: "machine" },
    },
    { ...artifact, roomId: "room-a" },
  );
  await assert.rejects(workspace.read(linked.id), bad);
});
