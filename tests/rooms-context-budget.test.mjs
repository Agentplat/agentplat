import assert from "node:assert/strict";
import test from "node:test";
import {
  BoundedContextBuilder,
  InMemoryRoomRepository,
  RoomService,
} from "@agentplat/rooms";
import { createConversationFixture } from "./helpers/room-conversation-scenarios.mjs";

const profile = {
  modelId: "synthetic-model",
  maximumBytes: 100_000,
  maximumTokens: 10_000,
  countTokens: () => 0,
};

test("Room profile counts exact UTF-8 bytes and preserves policy and reference", async () => {
  const f = await createConversationFixture(new InMemoryRoomRepository());
  for (let index = 0; index < 10; index++) {
    await f.send(`sample-${index}`, { content: '🧪é"\\\n'.repeat(index + 1) });
  }
  await f.rooms.createArtifact("owner", "personal", {
    id: "artifact",
    title: "Sample",
    type: "text",
    content: "🧪",
  });
  await f.rooms.writeMemory("owner", "personal", {
    id: "memory",
    scope: "room",
    content: "café",
    source: "synthetic",
  });
  const policy = await f.rooms.createPolicy("owner", "personal", {
    name: "Read only",
  });
  const task = await f.rooms.createTask("owner", "personal", {
    stepId: "measure",
    threadId: "root",
    instruction: "Read",
    expectedOutput: "Text",
    expectedArtifactKind: "text",
  });
  const state = await f.rooms.getRoomState("owner", "personal");
  const participant = state.participants.find((p) => p.id === "mail");
  const build = (budgetProfile, options) =>
    new BoundedContextBuilder({
      selectContext: () => ({ scope: "room" }),
      ...options,
      budgetProfile,
    }).build(state, task, participant);

  const required = build(profile, {
    transcriptLimit: 1,
    artifactLimit: 0,
    memoryLimit: 0,
  });
  const exact = Buffer.byteLength(JSON.stringify(required));
  assert.equal(required.provenance.omittedMessageCount, 11);
  assert.equal(required.provenance.omittedArtifactCount, 1);
  assert.equal(required.provenance.omittedMemoryCount, 1);
  assert.deepEqual(required.policies, [policy]);
  assert.deepEqual(required.provenance.messageIds, [task.replyToMessageId]);
  assert.deepEqual(build({ ...profile, maximumBytes: exact }), required);
  assert.throws(
    () => build({ ...profile, maximumBytes: exact - 1 }),
    /byte budget/,
  );
  assert.throws(
    () => build(profile, { transcriptLimit: 0 }),
    /reference message/,
  );

  const counted = build({
    ...profile,
    maximumTokens: 2,
    dropOrder: ["memory", "artifacts", "transcript"],
    countTokens: (serialized, modelId) => {
      assert.equal(modelId, profile.modelId);
      const candidate = JSON.parse(serialized);
      return candidate.memory.length + candidate.artifacts.length + 2;
    },
  });
  assert.equal(counted.transcript.length, 12);
  assert.equal(counted.memory.length, 0);
  assert.equal(counted.artifacts.length, 0);
  assert.throws(
    () => build({ ...profile, countTokens: () => NaN }),
    /Invalid context token count/,
  );
  const rootFallback = new BoundedContextBuilder({
    transcriptLimit: 1,
    budgetProfile: { ...profile, referenceMessage: "reply-or-thread-root" },
  }).build(state, { ...task, replyToMessageId: undefined }, participant);
  assert.deepEqual(rootFallback.provenance.messageIds, ["root"]);
});

test("RoomService rejects over-budget required context before opening a run", async () => {
  const f = await createConversationFixture(new InMemoryRoomRepository());
  const task = await f.rooms.createTask("owner", "personal", {
    stepId: "measure",
    threadId: "root",
    assignedParticipantId: "mail",
    instruction: "Read",
    expectedOutput: "Text",
    expectedArtifactKind: "text",
    actionLevel: "read",
  });
  let inferenceCalls = 0;
  const rooms = new RoomService({
    repository: f.repository,
    runtime: {
      run: async () => {
        inferenceCalls++;
      },
    },
    contextBuilder: new BoundedContextBuilder({
      budgetProfile: { ...profile, maximumTokens: 0, countTokens: () => 1 },
    }),
  });
  await assert.rejects(
    rooms.runTask("owner", "personal", task.id),
    /token budget/,
  );
  assert.equal(inferenceCalls, 0);
  const state = await rooms.getRoomState("owner", "personal");
  assert.equal(state.runs.length, 0);
  assert.equal(state.contextSnapshots.length, 0);
});
