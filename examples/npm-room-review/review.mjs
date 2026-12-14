import assert from "node:assert/strict";
import { createInterface } from "node:readline/promises";
import { InMemoryEventBus } from "@agentplat/events";
import { InMemoryRoomRepository, RoomService } from "@agentplat/rooms";
import { createMockRuntime } from "@agentplat/runtime-mock";

const tenant = "demo";
const service = new RoomService({
  repository: new InMemoryRoomRepository(),
  eventPublisher: new InMemoryEventBus(),
  runtime: createMockRuntime({
    responses: ["Proposal: hold a 20-minute internal demo on Friday."],
  }),
});
const room = await service.createRoom(tenant, {
  title: "Team demo proposal",
  goal: "Review a draft agenda",
  createdBy: "reviewer",
});
const reviewer = await service.addParticipant(tenant, room.id, {
  id: "reviewer",
  type: "human",
  displayName: "Demo reviewer",
  role: "owner",
  permissions: ["approve"],
});
const agent = await service.addParticipant(tenant, room.id, {
  type: "agent",
  displayName: "Drafting agent",
  role: "writer",
  runtime: { platform: "mock", instructions: "Write a short proposal" },
});
const task = await service.createTask(tenant, room.id, {
  stepId: "draft-agenda",
  assignedParticipantId: agent.id,
  instruction: "Propose an internal demo agenda",
  expectedOutput: "One agenda proposal",
  expectedArtifactKind: "agenda",
});
assert.equal(
  (await service.runTask(tenant, room.id, task.id)).status,
  "completed",
);
const {
  artifacts: [draft],
} = await service.getRoomState(tenant, room.id);
const approval = await service.requestApproval(tenant, room.id, {
  targetType: "artifact",
  targetId: draft.id,
  requestedBy: agent.id,
});

console.log("Draft submitted for review:", draft.versions.at(-1).content);
const input = createInterface({ input: process.stdin, output: process.stdout });
try {
  const answer = (await input.question("Approve this draft? [y/N] "))
    .trim()
    .toLowerCase();
  const decision = answer === "y" ? "approved" : "rejected";
  const result = await service.resolveApproval(tenant, approval.id, decision, {
    decidedBy: reviewer.id,
    comment: "Local demonstration review",
  });
  assert.equal(result.status, decision);
  console.log(
    `Review recorded: ${result.status}. The Room lives in memory until this process exits.`,
  );
} finally {
  input.close();
}
