import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import { exportRoomV1 } from "@agentplat/rooms";

const schema = JSON.parse(
  readFileSync(
    new URL("../spec/schemas/room.schema.json", import.meta.url),
    "utf8",
  ),
);
const validate = new Ajv2020().compile(schema);
const room = {
  id: "room-1",
  tenantId: "tenant-1",
  title: "Review",
  goal: "Review a synthetic artifact",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:03:00Z",
  metadata: { source: "sample" },
};

function verifyRoomExport(exportRoom, input, expectedState) {
  const exported = JSON.parse(JSON.stringify(exportRoom(input)));
  assert.ok(
    validate(exported),
    `room.v1.schema: ${JSON.stringify(validate.errors)}`,
  );
  const { state, ...sdkFields } = exported;
  assert.equal(state, expectedState, "room.v1.state_mapping");
  assert.deepEqual(sdkFields, input, "room.v1.sdk_fields");
}

for (const [status, state, timestamps] of [
  ["active", "active", {}],
  ["paused", "paused", {}],
  ["completed", "closed", { completedAt: "2026-01-01T00:02:00Z" }],
  [
    "archived",
    "closed",
    {
      completedAt: "2026-01-01T00:02:00Z",
      archivedAt: "2026-01-01T00:03:00Z",
    },
  ],
]) {
  test(`Room V1 preserves ${status} as ${state}`, () => {
    verifyRoomExport(exportRoomV1, { ...room, status, ...timestamps }, state);
  });
}

test("Room V1 detects a missing state and loss of the archived SDK status", () => {
  const archived = { ...room, status: "archived" };
  assert.throws(
    () => verifyRoomExport((input) => input, archived, "closed"),
    /room\.v1\.schema/,
  );
  assert.throws(
    () =>
      verifyRoomExport(
        (input) => ({ ...exportRoomV1(input), status: "completed" }),
        archived,
        "closed",
      ),
    /room\.v1\.sdk_fields/,
  );
});
