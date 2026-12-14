import assert from "node:assert/strict";
import test from "node:test";

import { InMemoryRoomRepository, RoomService } from "@agentplat/rooms";
import { DefaultAgentRuntime } from "@agentplat/runtime";
import { createRoomsApp, headerTenantAuth } from "@agentplat/rooms-api";
import { createSyntheticIssuer } from "../../auth/test/oidc-fixture.mjs";
import { enterprisePolicy } from "../examples/enterprise-policy.mjs";

test("enterprise startup and request identity are fail-closed; local keeps its header", async () => {
  const service = { listRooms: async (tenant) => [tenant] };
  assert.throws(
    () => createRoomsApp({ profile: "enterprise", service }),
    /verified authenticator/,
  );
  assert.throws(
    () =>
      createRoomsApp({
        profile: "enterprise",
        service,
        auth: headerTenantAuth(),
      }),
    /verified authenticator/,
  );
  const headers = { "X-Agentplat-Tenant-Id": "example" };
  const local = createRoomsApp({ profile: "local", service });
  assert.deepEqual(await (await local.request("/rooms", { headers })).json(), {
    data: ["example"],
  });
  const enterprise = createRoomsApp({
    profile: "enterprise",
    service,
    auth: () => ({ tenantId: "example" }),
  });
  assert.equal((await enterprise.request("/rooms", { headers })).status, 401);
});

test("verified actors request, decide and consult Room approvals; revocation denies the next effect", async () => {
  const tenantId = "example";
  const roomId = "review";
  const bindings = new Map();
  const memberships = new Map();
  const effects = [];
  const decisions = [];
  const effectOrder = [];
  let afterFirstEffect;
  const runtime = new DefaultAgentRuntime();
  const guardedProvider = {
    supportedCheckpoints: ["pre_action"],
    async run(_agent, _input, context) {
      for (const operation of ["write", "write"]) {
        // Await before each effect, including repeated operations.
        await context.checkpoint({
          checkpoint: "pre_action",
          payload: { operation },
        });
        effects.push(operation);
        effectOrder.push("effect");
        if (afterFirstEffect) {
          const revoke = afterFirstEffect;
          afterFirstEffect = undefined;
          await revoke();
        }
      }
      return { status: "completed", output: "Recorded" };
    },
  };
  runtime.registerProvider("synthetic", guardedProvider);
  const rooms = new RoomService({
    repository: new InMemoryRoomRepository(),
    runtime,
    requireProtectedActionCheckpoints: true,
  });
  await rooms.createRoom(tenantId, {
    id: roomId,
    title: "Review",
    goal: "Authorize a synthetic write",
  });
  const agent = await rooms.addParticipant(tenantId, roomId, {
    type: "agent",
    displayName: "Synthetic agent",
    role: "worker",
    permissions: ["task.run"],
    runtime: { platform: "synthetic" },
  });
  for (const [userId, userType, permissions] of [
    ["submitter", "MACHINE", ["approval.request"]],
    ["reviewer", "HUMAN", ["room.read", "approval.resolve"]],
    ["reader", "HUMAN", ["room.read"]],
    ["administrator", "HUMAN", ["approval.revoke"]],
    ["expiry-worker", "MACHINE", ["approval.expire"]],
    ["other-tenant", "HUMAN", ["room.read", "approval.resolve"]],
    ["self-reviewer", "HUMAN", ["approval.request", "approval.resolve"]],
  ]) {
    const participant = await rooms.addParticipant(tenantId, roomId, {
      type: userType === "HUMAN" ? "human" : "agent",
      displayName: userId,
      role: userId,
      permissions,
      ...(userType === "MACHINE" && { runtime: { platform: "synthetic" } }),
    });
    bindings.set(userId, participant.id);
    memberships.set(`${userId}/rooms-client`, {
      active: true,
      context: {
        userId,
        userType,
        permissions,
        roles: permissions,
        tenantId: userId === "other-tenant" ? "another-tenant" : tenantId,
      },
    });
  }
  const issuer = await createSyntheticIssuer(memberships);
  // One synchronous transaction in this in-memory host. All policy instances
  // consult the same journal, including those created after a revocation.
  const commitDecision = (entry) => {
    if (entry.kind === "revocation") {
      decisions.push(entry);
      return { recorded: true };
    }
    const revoked = decisions.some(
      (prior) =>
        prior.kind === "revocation" &&
        prior.tenantId === entry.tenantId &&
        prior.roomId === entry.roomId &&
        prior.approvalId === entry.approvalId,
    );
    const allowed = entry.eligible && !revoked;
    decisions.push({ ...entry, allowed });
    effectOrder.push(allowed ? "allowed" : "denied");
    return { recorded: true, allowed };
  };
  const createPolicy = (journal = commitDecision) =>
    enterprisePolicy({
      identity: issuer.provider,
      rooms,
      tenantId,
      roomId,
      bindings,
      commitDecision: journal,
    });
  const policy = createPolicy();
  const app = createRoomsApp({
    profile: "enterprise",
    service: rooms,
    auth: policy.auth,
  });
  const request = async (user, path, body) =>
    new Request(`http://localhost${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: `Bearer ${await issuer.token(user)}`,
        "X-Agentplat-Tenant-Id": "spoofed",
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
  const send = async (...args) => app.fetch(await request(...args));
  const approvalRequest = `/rooms/${roomId}/approvals`;
  const createApproval = async (name, user = "submitter") => {
    const task = await rooms.createTask(tenantId, roomId, {
      stepId: name,
      assignedParticipantId: agent.id,
      instruction: "Write",
      expectedOutput: "Receipt",
      expectedArtifactKind: "receipt",
      actionLevel: "external_write",
    });
    const response = await send(user, approvalRequest, {
      targetType: "task",
      targetId: task.id,
      requestedBy: bindings.get("administrator"),
    });
    assert.equal(response.status, 201);
    const { data: approval } = await response.json();
    assert.equal(approval.requestedBy, bindings.get(user));
    return { task, approval };
  };

  const { task, approval } = await createApproval("revoked");
  const resolve = `/approvals/${approval.id}/approve`;
  assert.equal(
    (await send("reader", resolve, { decidedBy: bindings.get("reviewer") }))
      .status,
    403,
  );
  assert.equal((await send("submitter", resolve, {})).status, 403);
  assert.equal((await send("other-tenant", resolve, {})).status, 403);
  assert.equal((await send("reader", approvalRequest, {})).status, 403);
  assert.equal(
    (await send("reviewer", `/rooms/${roomId}/participants`, {})).status,
    403,
  );
  assert.equal(
    (await send("reviewer", `/approvals/${approval.id}/expire`, {})).status,
    403,
  );
  assert.equal(
    (await send("expiry-worker", `/approvals/${approval.id}/expire`, {}))
      .status,
    400,
  );

  const approved = await send("reviewer", resolve, {
    decidedBy: bindings.get("administrator"),
  });
  assert.equal(approved.status, 200);
  assert.equal(
    (await approved.json()).data.decidedBy,
    bindings.get("reviewer"),
  );
  const roomPath = `/rooms/${roomId}`;
  assert.equal((await send("submitter", roomPath)).status, 403);
  assert.equal((await send("other-tenant", roomPath)).status, 403);
  const consultation = await send("reader", roomPath);
  assert.equal(
    (await consultation.json()).data.approvals[0].status,
    "approved",
  );

  const self = await createApproval("self", "self-reviewer");
  assert.equal(
    (await send("self-reviewer", `/approvals/${self.approval.id}/approve`, {}))
      .status,
    403,
  );

  await assert.rejects(
    policy.revoke(await request("reviewer", "/revoke"), approval.id),
    { code: "FORBIDDEN" },
  );
  await policy.revoke(await request("administrator", "/revoke"), approval.id);
  await assert.rejects(
    createPolicy().runProtected(task.id, approval.id, "write"),
    /Effect denied/,
  );
  assert.deepEqual(effects, []);
  assert.equal(decisions[0].actorId, bindings.get("administrator"));
  assert.equal(decisions[1].allowed, false);
  assert.equal(decisions[1].eligible, true);
  const historical = (await rooms.getRoomState(tenantId, roomId)).approvals[0];
  assert.equal(historical.requestedBy, bindings.get("submitter"));
  assert.equal(historical.decidedBy, bindings.get("reviewer"));
  assert.equal(historical.status, "approved");

  for (const [label, journal, reason] of [
    ["missing-ack", () => ({ allowed: true }), /Decision not confirmed/],
    ["unknown-decision", () => ({ recorded: true }), /Effect denied/],
    [
      "unavailable",
      async () => {
        throw new Error("Journal offline");
      },
      /Journal offline/,
    ],
  ]) {
    const pending = await createApproval(label);
    const id = pending.approval.id;
    assert.equal(
      (await send("reviewer", `/approvals/${id}/approve`, {})).status,
      200,
    );
    await assert.rejects(
      createPolicy(journal).runProtected(pending.task.id, id, "write"),
      reason,
    );
    assert.deepEqual(effects, []);
  }

  const allowed = await createApproval("allowed");
  assert.equal(
    (await send("reviewer", `/approvals/${allowed.approval.id}/approve`, {}))
      .status,
    200,
  );
  await policy.runProtected(allowed.task.id, allowed.approval.id, "write");
  assert.deepEqual(effects, ["write", "write"]);
  assert.deepEqual(effectOrder, [
    "denied",
    "allowed",
    "effect",
    "allowed",
    "effect",
  ]);
  assert.deepEqual(
    decisions.slice(2).map(({ allowed }) => allowed),
    [true, true],
  );

  const partial = await createApproval("between-effects");
  const id = partial.approval.id;
  assert.equal(
    (await send("reviewer", `/approvals/${id}/approve`, {})).status,
    200,
  );
  const worker = createPolicy();
  afterFirstEffect = async () => {
    await policy.revoke(await request("administrator", "/revoke"), id);
  };
  await assert.rejects(
    worker.runProtected(partial.task.id, id, "write"),
    /Effect denied/,
  );
  assert.deepEqual(effectOrder.slice(-3), ["allowed", "effect", "denied"]);
  assert.equal(effects.length, 3);
  assert.deepEqual(
    decisions.filter((d) => d.approvalId === id).map((d) => d.kind),
    ["pre_action", "revocation", "pre_action"],
  );
});
