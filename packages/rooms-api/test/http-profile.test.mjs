import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { AgentPlatError } from "@agentplat/core";
import {
  InMemoryRoomExecutionSessionStore,
  InMemoryRoomRepository,
  RoomExecutionCoordinator,
  RoomService,
} from "@agentplat/rooms";
import { createRoomsApp, createRoomsOpenApi } from "@agentplat/rooms-api";
import { DefaultAgentRuntime } from "@agentplat/runtime";
import { createSyntheticIssuer } from "../../auth/test/oidc-fixture.mjs";
import { enterprisePolicy } from "../examples/enterprise-policy.mjs";

const exec = promisify(execFile);
const generator = fileURLToPath(
  new URL("../examples/generate-python-client.py", import.meta.url),
);
const roomPath = "/rooms/review";
const executionPath = roomPath + "/execution-sessions/session";

test("OpenAPI selects authentication, conversation, execution and SSE features", () => {
  const local = createRoomsOpenApi();
  assert.deepEqual(local.paths, {});
  assert.equal(
    local.components.securitySchemes.roomsIdentity.name,
    "X-Agentplat-Tenant-Id",
  );
  assert.equal(
    Object.keys(createRoomsOpenApi({ executionEventStream: true }).paths)
      .length,
    0,
  );
  const full = createRoomsOpenApi({
    conversations: true,
    execution: true,
    executionEventStream: true,
  });
  assert.equal(Object.keys(full.paths).length, 6);
  const body =
    full.paths["/rooms/{roomId}/execution-sessions/{sessionId}/interventions"]
      .post.requestBody.content["application/json"].schema;
  assert.ok(body.required.includes("requestedByParticipantId"));
});

test(
  "an OpenAPI-generated Python client reads, requests a human intervention and resumes event reads",
  {
    timeout: 15_000,
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "rooms-http-profile-"));
    t.after(() => rm(dir, { force: true, recursive: true }));

    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const runtime = new DefaultAgentRuntime();
    runtime.registerProvider("synthetic", {
      async run() {
        await release.promise;
        return { status: "completed", output: "Done" };
      },
    });
    const rooms = new RoomService({
      repository: new InMemoryRoomRepository(),
      runtime,
    });
    const execution = new RoomExecutionCoordinator(
      rooms,
      new InMemoryRoomExecutionSessionStore(),
    );
    const tenantId = "example";
    const roomId = "review";
    const sessionId = "session";
    const binding = { tenantId, roomId, sessionId };
    await rooms.createRoom(tenantId, {
      id: roomId,
      title: "Review",
      goal: "Review synthetic work",
    });
    await rooms.addParticipant(tenantId, roomId, {
      id: "reviewer",
      type: "human",
      displayName: "Reviewer",
      role: "reviewer",
      permissions: ["run.intervene"],
    });
    await rooms.addParticipant(tenantId, roomId, {
      id: "agent",
      type: "agent",
      displayName: "Agent",
      role: "worker",
      permissions: ["task.run"],
      runtime: { platform: "synthetic" },
    });
    for (const id of ["first", "second"]) {
      await rooms.sendMessage(tenantId, roomId, {
        id,
        content: id,
        role: "human",
      });
    }
    const task = await rooms.createTask(tenantId, roomId, {
      stepId: "draft",
      assignedParticipantId: "agent",
      instruction: "Draft",
      expectedOutput: "Draft",
      expectedArtifactKind: "draft",
      actionLevel: "read",
    });
    const running = rooms.runTask(tenantId, roomId, task.id, {
      async onStarted({ run }) {
        await execution.openSession({ ...binding, runId: run.id });
        started.resolve();
      },
    });
    t.after(async () => {
      release.resolve();
      await running;
    });
    await Promise.race([started.promise, running]);

    const issuer = await createSyntheticIssuer(
      new Map([
        [
          "human/rooms-client",
          {
            active: true,
            context: {
              userId: "human",
              tenantId,
              userType: "HUMAN",
              roles: ["reviewer"],
              permissions: ["room.read", "run.intervene"],
            },
          },
        ],
      ]),
    );
    const policy = enterprisePolicy({
      tenantId,
      roomId,
      rooms,
      identity: issuer.provider,
      bindings: new Map([["human", "reviewer"]]),
    });
    const app = createRoomsApp({
      service: rooms,
      conversations: rooms,
      execution,
      profile: "enterprise",
      auth: policy.auth,
    });
    const token = await issuer.token("human");
    const headers = {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    };
    for (const [path, options] of [
      [`${roomPath}/messages?limit=201`, {}],
      [`${executionPath}/events?after=-1`, {}],
      [`${executionPath}/events?after=0x1`, {}],
      [
        `${executionPath}/interventions`,
        { method: "POST", body: '{"operationId":42}' },
      ],
    ]) {
      const response = await app.request(path, { ...options, headers });
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error.code, "VALIDATION_ERROR");
    }

    const server = createServer(async (incoming, outgoing) => {
      try {
        const chunks = [];
        for await (const chunk of incoming) chunks.push(chunk);
        const response = await app.request(incoming.url, {
          method: incoming.method,
          headers: incoming.headers,
          body: chunks.length ? Buffer.concat(chunks) : undefined,
        });
        outgoing.writeHead(
          response.status,
          Object.fromEntries(response.headers),
        );
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      } catch {
        outgoing.writeHead(500).end();
      }
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));

    const spec = createRoomsOpenApi({
      profile: "enterprise",
      conversations: true,
      execution: true,
    });
    assert.equal(
      spec.components.securitySchemes.roomsIdentity.scheme,
      "bearer",
    );
    const specFile = join(dir, "openapi.json");
    await writeFile(specFile, JSON.stringify(spec));
    await exec("python3", [generator, specFile, join(dir, "rooms_client.py")], {
      cwd: dir,
    });
    await exec(
      "python3",
      [
        "-c",
        `
import os
from rooms_client import RoomsClient

client = RoomsClient(os.environ["ROOMS_URL"], os.environ["ROOMS_TOKEN"])
first = client.listMessages("review", limit=1)
assert first["hasMore"]
second = client.listMessages("review", limit=1, cursor=first["nextCursor"])
first_id = first["messages"][0]["id"]
assert second["messages"][0]["id"] != first_id
assert client.getMessage("review", first_id)["content"] == first_id
session = client.getExecutionSession("review", "session")
cursor = session["events"][-1]["sequence"]
updated = client.requestIntervention("review", "session", {
    "expectedRevision": session["revision"],
    "operationId": "follow-up",
    "instruction": "Check the draft",
    "checkpoint": "pre_step",
    "requestedByParticipantId": "spoofed",
})
assert updated["interventions"][0]["requestedByParticipantId"] == "reviewer"
events = client.listExecutionEvents("review", "session", after=cursor)
assert [(event["sequence"], event["type"]) for event in events] == [
    (cursor + 1, "intervention_requested"),
]
assert client.listExecutionEvents("review", "session", after=events[-1]["sequence"]) == []
`,
      ],
      {
        cwd: dir,
        env: {
          ...process.env,
          ROOMS_URL: `http://127.0.0.1:${server.address().port}`,
          ROOMS_TOKEN: token,
        },
      },
    );
    const session = await execution.getSession(binding);
    await execution.resolveIntervention({
      ...binding,
      expectedRevision: session.revision,
      operationId: "follow-up",
      resolution: "applied",
    });
    release.resolve();
    assert.equal((await running).status, "completed");
  },
);

for (const profile of ["local", "enterprise"]) {
  test(`${profile} documents every pre-response error, including SSE and upstream failures`, async () => {
    const spec = createRoomsOpenApi({
      profile,
      conversations: true,
      execution: true,
      executionEventStream: true,
    });
    for (const methods of Object.values(spec.paths)) {
      for (const operation of Object.values(methods)) {
        const errors = Object.keys(operation.responses).filter(
          (key) => Number(key) >= 400,
        );
        assert.deepEqual(errors, [
          "400",
          "401",
          "403",
          "404",
          "409",
          "422",
          "500",
          "502",
        ]);
        for (const code of errors)
          assert.equal(
            operation.responses[code].$ref,
            "#/components/responses/Error",
          );
      }
    }
    for (const [error, status, code] of [
      [
        new AgentPlatError("ADAPTER_ERROR", "Unavailable", {
          details: { internal: true },
        }),
        502,
        "ADAPTER_ERROR",
      ],
      [
        new AgentPlatError("VALIDATION_ERROR", "Rejected", { statusCode: 422 }),
        422,
        "VALIDATION_ERROR",
      ],
      [new Error("private failure"), 500, "INTERNAL_ERROR"],
    ]) {
      const app = createRoomsApp({
        profile,
        service: {},
        conversations: {},
        execution: {},
        executionEventStream: () =>
          assert.fail("Must authenticate before opening the stream"),
        auth: async () => {
          throw error;
        },
      });
      for (const path of [
        roomPath + "/messages",
        executionPath + "/events/stream",
      ]) {
        const response = await app.request(path);
        assert.equal(response.status, status);
        assert.match(response.headers.get("content-type"), /application\/json/);
        const body = await response.json();
        assert.equal(body.error.code, code);
        assert.equal(typeof body.error.message, "string");
        assert.ok(!Object.hasOwn(body.error, "details"));
        assert.doesNotMatch(body.error.message, /private failure/);
      }
    }
  });
}
