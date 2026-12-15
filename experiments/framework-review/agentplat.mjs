import { RoomService } from "@agentplat/rooms";
import {
  PostgresRoomRepository,
  runMigrations,
} from "@agentplat/rooms-postgres";
import { draft } from "./contract.mjs";

export async function open(pool, id, setup) {
  if (setup) await runMigrations(pool);
  const tenant = "synthetic";
  const rooms = new RoomService({
    repository: new PostgresRoomRepository(pool),
  });
  const reviewer = id + "-reviewer";
  const request = (version) =>
    rooms.requestApproval(tenant, id, {
      id: id + "-review-" + version,
      targetType: "artifact",
      targetId: id + "-draft",
    });
  return {
    async start(input) {
      await rooms.createRoom(tenant, {
        id,
        title: "Review",
        goal: "Approve a revised cap",
      });
      await rooms.addParticipant(tenant, id, {
        id: reviewer,
        type: "human",
        displayName: "Reviewer",
        role: "reviewer",
        permissions: ["approval.resolve"],
      });
      await rooms.createArtifact(tenant, id, {
        id: id + "-draft",
        title: "Purchase",
        type: "proposal",
        content: input.versions[0],
      });
      await request(1);
    },
    async decide(input) {
      await rooms.resolveApproval(
        tenant,
        id + "-review-" + input.version,
        input.status,
        { decidedBy: input.reviewer },
      );
      if (input.status === "needs_revision") {
        await rooms.createArtifactVersion(tenant, id, id + "-draft", {
          content: draft(id, 2),
        });
        await request(2);
      }
    },
    async read() {
      const state = await rooms.getRoomState(tenant, id);
      const versions = state.artifacts[0].versions.map((v) => v.content);
      const decisions = state.approvals
        .filter((a) => a.status !== "requested")
        .sort((a, b) => a.targetVersion - b.targetVersion)
        .map((a) => ({
          version: a.targetVersion,
          status: a.status,
          reviewer: a.decidedBy,
          hash: versions[a.targetVersion - 1].hash,
        }));
      return { versions, decisions };
    },
  };
}
