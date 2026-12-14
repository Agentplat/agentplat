import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";

const json = (file) =>
  JSON.parse(readFileSync(new URL(`../spec/${file}`, import.meta.url), "utf8"));
const ajv = new Ajv2020();
const cases = [
  [
    "artifact",
    {
      id: "artifact-1",
      scope: "tenant-a/room-1",
      type: "text",
      provenance: { author: "author-a" },
    },
    {
      id: "artifact-1",
      scope: "tenant-a/room-1",
      type: "text",
      provenance: {},
    },
  ],
  [
    "handoff",
    json("fixtures/valid/handoff.json"),
    json("fixtures/invalid/handoff.json"),
  ],
  [
    "memory-scope",
    {
      id: "scope-1",
      tenantId: "tenant-a",
      resourceType: "room",
      roomId: "room-1",
    },
    { id: "scope-1", resourceType: "room", roomId: "room-1" },
  ],
];

for (const [name, valid, invalid] of cases) {
  const validate = ajv.compile(json(`schemas/${name}.schema.json`));
  const verify = (implementation) => {
    assert.equal(implementation(valid), true, `${name}.v1.accept_valid`);
    assert.equal(
      implementation(invalid),
      false,
      `${name}.v1.reject_missing_required_fields`,
    );
  };
  test(`Level 2 ${name} validates required fields and detects an accept-all implementation`, () => {
    verify(validate);
    assert.throws(
      () => verify(() => true),
      new RegExp(`${name}\\.v1\\.reject_missing_required_fields`),
    );
  });
}
