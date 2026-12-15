import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { RoomService } from "@agentplat/rooms";
import { rehearseExpiry } from "./backup-retention.mjs";
import { verifyActiveUpgrade } from "./active-upgrade.mjs";
import { verifyPrivateRecovery } from "./private-recovery.mjs";
import {
  PostgresAgentRoomOperationalEventStore,
  PostgresRoomRepository,
  createPostgresPool,
  runMigrations,
} from "@agentplat/rooms-postgres";

const objectives = { rtoMs: 60_000, rpoMs: 30_000, missingApprovals: 1 };
const directory = await mkdtemp("/tmp/agentplat-restore-");
const data = join(directory, "pg");
const archive = join(directory, "rooms.dump");
const user = "rehearsal";
const tenantId = "organization-a";
const roomId = "proposal";
const schema = "rooms";
const at = new Date("2026-01-01T00:00:00Z");
const port = "5432";
let runtimeCalls = 0;
const runtime = {
  registerProvider() {},
  async run() {
    runtimeCalls += 1;
    return { status: "completed", output: "Synthetic draft" };
  },
};
const connectionArgs = ["-h", directory, "-p", port, "-U", user];
const env = { PATH: process.env.PATH, LC_ALL: "C" };

function pg(command, ...args) {
  return execFileSync(command, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function openPool(database) {
  // This rehearsal must never connect using the application's DATABASE_URL.
  return createPostgresPool({
    connectionString: "",
    host: directory,
    port: Number(port),
    user,
    database,
    ssl: false,
    max: 1,
  });
}

function open(database) {
  const pool = openPool(database);
  const repository = new PostgresRoomRepository(pool, { schema });
  const service = new RoomService({ repository, runtime, clock: () => at });
  return { pool, repository, service };
}

const requestApproval = (service, id) =>
  service.requestApproval(tenantId, roomId, {
    id,
    targetType: "room",
    targetId: roomId,
    action: id,
    expiresAt: "2026-01-02T00:00:00Z",
  });

async function snapshot({ pool, repository }) {
  const operationalEvents = new PostgresAgentRoomOperationalEventStore(pool, {
    schema,
  });
  return {
    state: await repository.getRoomState(tenantId, roomId),
    events: await repository.listEvents(tenantId, roomId),
    operationalEvents: await operationalEvents.listAfter({
      tenantId,
      roomId,
      afterSequence: 0,
      limit: 100,
    }),
  };
}

let initialized = false;
let source;
let target;
try {
  pg(
    "initdb",
    "-D",
    data,
    "-U",
    user,
    "--auth-local=trust",
    "--auth-host=reject",
  );
  initialized = true;
  pg(
    "pg_ctl",
    "-D",
    data,
    "-l",
    join(directory, "postgres.log"),
    "-o",
    "-c listen_addresses='' -k " + directory + " -p " + port,
    "-w",
    "start",
  );
  pg("createdb", ...connectionArgs, "source");
  source = open("source");
  await runMigrations(source.pool, { schema, createSchema: true });
  await source.service.createRoom(tenantId, {
    id: roomId,
    title: "Proposal",
    goal: "Review a synthetic draft",
  });
  await source.service.addParticipant(tenantId, roomId, {
    id: "reviewer",
    type: "human",
    displayName: "Reviewer",
    role: "reviewer",
    permissions: ["approval.resolve"],
    boundaries: [],
  });
  await requestApproval(source.service, "decided");
  const decided = await source.service.resolveApproval(
    tenantId,
    "decided",
    "approved",
    { decidedBy: "reviewer" },
  );
  const writer = await source.service.addParticipant(tenantId, roomId, {
    id: "writer",
    type: "agent",
    displayName: "Writer",
    role: "writer",
    runtime: { platform: "mock" },
  });
  const task = await source.service.createTask(tenantId, roomId, {
    id: "draft",
    stepId: "draft",
    assignedParticipantId: writer.id,
    instruction: "Generate a synthetic draft",
    expectedOutput: "Draft",
    expectedArtifactKind: "note",
    approvalRequired: true,
  });
  await source.service.requestApproval(tenantId, roomId, {
    id: "pending",
    targetType: "task",
    targetId: task.id,
    expiresAt: "2026-01-02T00:00:00Z",
  });
  const pending = await source.repository.getApproval(tenantId, "pending");
  const expected = await snapshot(source);
  assert.ok(expected.events.length);
  assert.ok(expected.operationalEvents.length);

  // The fixture is quiescent during the snapshot. Start the RPO clock before the dump.
  const backupAt = performance.now();
  pg("pg_dump", ...connectionArgs, "-Fc", "-f", archive, "source");
  const lost = await requestApproval(source.service, "after-backup");
  const interruptedAt = performance.now();
  await source.pool.end();
  source = undefined;

  pg("createdb", ...connectionArgs, "restored");
  pg(
    "pg_restore",
    ...connectionArgs,
    "--single-transaction",
    "--exit-on-error",
    "-d",
    "restored",
    archive,
  );
  target = open("restored");
  assert.deepEqual(await snapshot(target), expected);
  assert.deepEqual(
    await target.repository.getApproval(tenantId, decided.id),
    decided,
  );
  assert.deepEqual(
    await target.repository.getApproval(tenantId, pending.id),
    pending,
  );
  assert.equal(
    await target.repository.getApproval(tenantId, lost.id),
    undefined,
  );
  await assert.rejects(
    target.service.resolveApproval(tenantId, decided.id, "approved", {
      decidedBy: "reviewer",
    }),
    /already been resolved/,
  );
  await assert.rejects(
    target.service.resolveApproval(tenantId, pending.id, "approved", {
      decidedBy: "unassigned",
    }),
    /human room participant/,
  );
  await assert.rejects(
    target.service.runTask(tenantId, roomId, task.id),
    /approval/i,
  );
  assert.equal(runtimeCalls, 0);
  const resumed = await target.service.resolveApproval(
    tenantId,
    pending.id,
    "approved",
    { decidedBy: "reviewer" },
  );
  assert.equal(resumed.status, "approved");
  const run = await target.service.runTask(tenantId, roomId, task.id);
  assert.equal(run.status, "completed");
  await assert.rejects(
    target.service.runTask(tenantId, roomId, task.id),
    /already claimed/,
  );
  assert.equal(runtimeCalls, 1);
  const recovered = await snapshot(target);
  assert.ok(
    recovered.state.runs.some(
      ({ id, status }) => id === run.id && status === "completed",
    ),
  );
  assert.deepEqual(
    recovered.events.slice(0, expected.events.length),
    expected.events,
  );
  assert.ok(
    recovered.operationalEvents.length > expected.operationalEvents.length,
  );
  const observed = {
    rtoMs: Math.ceil(performance.now() - interruptedAt),
    rpoMs: Math.ceil(interruptedAt - backupAt),
    missingApprovals: 1,
  };
  for (const [metric, target] of Object.entries(objectives)) {
    assert.ok(
      observed[metric] <= target,
      `${metric}: ${observed[metric]} > ${target}`,
    );
  }
  // Private data has a separate ledger and recovery gate. Keep it out of
  // the timing objectives for the shared Room exercise above.
  const cluster = {
    openPool,
    expire: (mode, ledger) => {
      assert.ok(["policies", "schemas"].includes(mode));
      return rehearseExpiry(
        join(directory, mode + ".dump"),
        join(directory, mode + "_restored.dump"),
        ledger,
      );
    },
    create: (name) => pg("createdb", ...connectionArgs, name),
    dump: (name) =>
      pg(
        "pg_dump",
        ...connectionArgs,
        "-Fc",
        "-f",
        join(directory, name + ".dump"),
        name,
      ),
    restore: (from, to) =>
      pg(
        "pg_restore",
        ...connectionArgs,
        "--single-transaction",
        "--exit-on-error",
        "-d",
        to,
        join(directory, from + ".dump"),
      ),
  };
  const privateRecovery = await verifyPrivateRecovery(cluster);
  const args = process.argv.slice(2);
  assert.ok(
    args.length === 0 || args.length === 2,
    "Supply both installed node_modules paths",
  );
  const upgrade = args.length
    ? await verifyActiveUpgrade(cluster, ...args)
    : undefined;
  console.log(
    JSON.stringify(
      {
        privateRecovery,
        upgrade,
        objectives,
        observed,
        domainEvents: expected.events.length,
        operationalEvents: expected.operationalEvents.length,
        lostApproval: lost.id,
        resumedApproval: resumed.id,
        resumedTask: task.id,
        runtimeCalls,
        externalEffects: 0,
      },
      null,
      2,
    ),
  );
} finally {
  await Promise.all([source?.pool.end(), target?.pool.end()]);
  if (initialized) {
    // pg_ctl status also reports a cleanly stopped server after a failed start.
    try {
      pg("pg_ctl", "-D", data, "status");
      pg("pg_ctl", "-D", data, "-m", "fast", "-w", "stop");
    } catch (error) {
      if (error.status !== 3) throw error;
    }
  }
  await rm(directory, { recursive: true, force: true });
}
