// Optional two-version rehearsal invoked by rooms-restore.mjs in its private cluster.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const tenant = "example";
const room = "continuity";
const schema = "active_upgrade";
const start = Date.parse("2026-01-01T00:00:00Z");

async function distribution(directory, version) {
  async function load(name) {
    const root = resolve(directory, "@agentplat", name);
    const pkg = JSON.parse(
      await readFile(resolve(root, "package.json"), "utf8"),
    );
    assert.equal(pkg.name, "@agentplat/" + name);
    assert.equal(pkg.version, version);
    return import(pathToFileURL(resolve(root, pkg.exports["."].import)));
  }
  return { rooms: await load("rooms"), pg: await load("rooms-postgres") };
}

function service(sdk, pool, clock, run) {
  return new sdk.rooms.RoomService({
    repository: new sdk.pg.PostgresRoomRepository(pool, { schema }),
    clock,
    runtime: { run },
  });
}

export async function verifyActiveUpgrade(cluster, previous, current) {
  const old = await distribution(previous, "1.11.0");
  const next = await distribution(current, "1.12.0");
  cluster.create("active_work");
  const db = cluster.openPool("active_work");
  let rollback, peer;
  try {
    assert.equal(
      (await old.pg.runMigrations(db, { schema, createSchema: true }))
        .currentVersion,
      20,
    );
    const first = service(
      old,
      db,
      () => new Date(start),
      () => assert.fail("Unexpected dispatch"),
    );
    await first.createRoom(tenant, {
      id: room,
      title: "Review",
      goal: "Recover work",
    });
    await first.addParticipant(tenant, room, {
      id: "writer",
      type: "agent",
      displayName: "Writer",
      role: "writer",
      runtime: { platform: "mock" },
    });
    await first.addParticipant(tenant, room, {
      id: "reviewer",
      type: "human",
      displayName: "Reviewer",
      role: "reviewer",
      permissions: ["approval.resolve"],
    });
    for (const id of ["interrupted", "gated"]) {
      await first.createTask(tenant, room, {
        id,
        stepId: id,
        assignedParticipantId: "writer",
        instruction: "Write a synthetic draft",
        expectedOutput: "Note",
        expectedArtifactKind: "note",
        approvalRequired: id === "gated",
      });
    }
    await first.requestApproval(tenant, room, {
      id: "pending",
      targetType: "task",
      targetId: "gated",
    });
    // Exit after the old worker has committed its claim and before any effect.
    const worker = spawnSync(
      process.execPath,
      [fileURLToPath(import.meta.url), "claim"],
      {
        cwd: new URL(".", import.meta.url),
        encoding: "utf8",
        timeout: 30000,
        env: {
          PATH: process.env.PATH,
          OLD_MODULES: resolve(previous),
          PGHOST: db.options.host,
          PGPORT: String(db.options.port),
          PGUSER: db.options.user,
          PGDATABASE: "active_work",
        },
      },
    );
    assert.equal(worker.status, 77, worker.stderr);
    const before = await first.getRoomState(tenant, room);
    assert.equal(before.runs.length, 1);
    const [claim] = before.runs;
    assert.equal(claim.status, "running");
    assert.equal(before.approvals[0].status, "requested");

    cluster.dump("active_work");
    cluster.create("rollback_work");
    cluster.restore("active_work", "rollback_work");
    rollback = cluster.openPool("rollback_work");
    assert.equal(
      (await old.pg.getMigrationStatus(rollback, { schema })).currentVersion,
      20,
    );
    const backup = service(
      old,
      rollback,
      () => new Date(start),
      () => assert.fail("Rollback must stay fenced"),
    );
    assert.deepEqual(await backup.getRoomState(tenant, room), before);

    assert.deepEqual(
      (await next.pg.getMigrationStatus(db, { schema })).pendingVersions,
      [21],
    );
    assert.equal(
      (await next.pg.runMigrations(db, { schema })).currentVersion,
      21,
    );
    let now = start,
      calls = 0;
    const clock = () => new Date(now);
    const run = async () => ({
      status: "completed",
      output: "Draft " + ++calls,
    });
    const resumed = service(next, db, clock, run);
    peer = cluster.openPool("active_work");
    const competitor = service(next, peer, clock, run);
    assert.deepEqual(await resumed.getRoomState(tenant, room), before);
    await assert.rejects(resumed.runTask(tenant, room, "interrupted"), {
      code: "CONFLICT",
    });
    await assert.rejects(resumed.runTask(tenant, room, "gated"), /approval/i);
    assert.equal(calls, 0);
    now = Date.parse(claim.leaseExpiresAt) + 1;
    const attempts = await Promise.allSettled(
      [resumed, competitor].map((worker) =>
        worker.runTask(tenant, room, "interrupted"),
      ),
    );
    assert.equal(
      attempts.filter(
        (a) => a.status === "fulfilled" && a.value.status === "completed",
      ).length,
      1,
    );
    assert.equal(
      attempts.find((a) => a.status === "rejected")?.reason.code,
      "CONFLICT",
    );
    assert.equal(calls, 1);
    await resumed.resolveApproval(tenant, "pending", "approved", {
      decidedBy: "reviewer",
    });
    await resumed.runTask(tenant, room, "gated");
    const state = await resumed.getRoomState(tenant, room);
    assert.equal(state.runs.find((r) => r.id === claim.id).status, "failed");
    assert.equal(state.runs.filter((r) => r.status === "completed").length, 2);
    assert.equal(state.artifacts.length, 2);
    assert.equal(calls, 2);
    return {
      from: 20,
      to: 21,
      rollbackVerified: true,
      recovered: 1,
      completed: 2,
      runtimeCalls: calls,
    };
  } finally {
    await Promise.all([db.end(), rollback?.end(), peer?.end()]);
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url &&
  process.argv[2] === "claim"
) {
  assert.ok(process.env.PGHOST?.startsWith("/tmp/agentplat-restore-"));
  const sdk = await distribution(process.env.OLD_MODULES, "1.11.0");
  const pool = sdk.pg.createPostgresPool({
    connectionString: "",
    host: process.env.PGHOST,
    database: "active_work",
    ssl: false,
  });
  const worker = service(
    sdk,
    pool,
    () => new Date(start),
    () => assert.fail("Exited too late"),
  );
  await worker.runTask(tenant, room, "interrupted", {
    onStarted: () => process.exit(77),
  });
}
