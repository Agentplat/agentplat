// Run only inside the isolated API container.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const phase = process.argv[2];
assert.ok(["start", "outage", "recover"].includes(phase));
const routes = (await readFile("/proc/net/route", "utf8"))
  .trim()
  .split("\n")
  .slice(1);
assert.ok(
  !routes.some((line) => line.trim().split(/\s+/)[1] === "00000000"),
  "Unexpected default route",
);
const base = "http://127.0.0.1:3000";
async function request(path, body, failure = false) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      "x-agentplat-tenant-id": "synthetic",
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const result = await r.json();
  if (failure) {
    assert.ok(
      r.status >= 500 && result.error?.code,
      "Expected a service error",
    );
    return;
  }
  assert.ok(r.ok, `Unexpected HTTP ${r.status}`);
  return result.data;
}
const room = "/rooms/isolated";
if (phase === "start") {
  await request("/rooms", {
    id: "isolated",
    title: "Local review",
    goal: "Review a synthetic note",
  });
  await request(room + "/participants", {
    id: "writer",
    type: "agent",
    displayName: "Writer",
    role: "writer",
    permissions: ["task.run.draft"],
    runtime: {
      platform: "proposal",
      instructions: "Use only the supplied facts. Reply in one short sentence.",
    },
  });
  for (const id of ["first", "second"]) {
    await request(room + "/tasks", {
      id,
      stepId: id,
      assignedParticipantId: "writer",
      instruction: "Repeat the synthetic code GREEN.",
      expectedOutput: "A brief note",
      expectedArtifactKind: "note",
      actionLevel: "draft",
    });
  }
}
const failed = phase === "outage";
const id = phase === "start" ? "first" : "second";
await request(room + "/tasks/" + id + "/run", {}, failed);
const state = await request(room);
assert.equal(
  state.tasks.find((t) => t.id === id)?.status,
  failed ? "failed" : "completed",
);
assert.equal(state.artifacts.length, phase === "recover" ? 2 : 1);
assert.equal(
  state.runs.filter((run) => run.status === "failed").length,
  phase === "start" ? 0 : 1,
);
for (const artifact of state.artifacts)
  assert.ok(artifact.versions.at(-1).content);
console.log(
  JSON.stringify({
    phase,
    artifacts: state.artifacts.length,
    completed: state.runs.filter((r) => r.status === "completed").length,
    failed: state.runs.filter((r) => r.status === "failed").length,
  }),
);
