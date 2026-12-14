import assert from "node:assert/strict";
import test from "node:test";

import { createSyntheticIssuer } from "../packages/auth/test/oidc-fixture.mjs";

test("JWT access tokens use trusted keys and live human and machine membership", async () => {
  const human = {
    userId: "reviewer",
    userType: "HUMAN",
    tenantId: "example",
    roles: [],
    permissions: [],
  };
  const machine = {
    userId: "worker",
    userType: "MACHINE",
    tenantId: "example",
    roles: [],
    permissions: [],
  };
  const memberships = new Map([
    ["human/rooms-client", { active: true, context: human }],
    ["machine/rooms-client", { active: true, context: machine }],
  ]);
  const issuer = await createSyntheticIssuer(memberships);
  const authenticate = (token) =>
    issuer.provider.authenticate({
      headers: { authorization: `Bearer ${token}` },
    });
  const humanToken = await issuer.token("human", {
    claims: { roles: ["admin"], tenantId: "spoof" },
  });
  assert.deepEqual(await authenticate(humanToken), human);
  assert.deepEqual(await authenticate(await issuer.token("machine")), machine);

  const rejected = { code: "UNAUTHORIZED" };
  for (const token of [
    await issuer.token("outsider"),
    await issuer.token("human", { claims: { exp: 1 } }),
    await issuer.token("human", { claims: { aud: "different-api" } }),
    await issuer.token("human", {
      claims: { iss: "https://other.example.invalid" },
    }),
    await issuer.token("human", { claims: { client_id: "different-client" } }),
    await issuer.token("human", { typ: "JWT" }),
  ]) {
    await assert.rejects(authenticate(token), rejected);
  }
  await issuer.createKey("rotated");
  const rotated = await issuer.token("human", { kid: "rotated" });
  await assert.rejects(authenticate(rotated), rejected);
  issuer.useKeys("initial", "rotated");
  assert.deepEqual(await authenticate(rotated), human);
  assert.deepEqual(await authenticate(humanToken), human);
  issuer.useKeys("rotated");
  await assert.rejects(authenticate(humanToken), rejected);

  memberships.get("human/rooms-client").active = false;
  await assert.rejects(authenticate(rotated), rejected);
});
