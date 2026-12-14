import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runPostgresMigrations } from "@agentplat/postgres";
import {
  checkRoomPostgresMigrationReadiness,
  createPostgresPool,
  getMigrationStatus,
  migrationDirectory,
  rollbackConfirmation,
  roomConversationMigrations,
  runIncrementalEvidenceMigrations,
  runMemoryRevisionMigrations,
  runMigrations,
  runPlannerOperationsMigrations,
  runRoomConversationMigrations,
  runRoomFollowupMigrations,
} from "../dist/index.js";
import {
  loadRoomMigrations,
  roomMigrationFileStem,
  roomMigrationLedgers,
} from "../dist/migration-inventory.js";
import {
  migrationGuide,
  renderMigrationGuide,
} from "../scripts/migration-guide.mjs";

const historical = JSON.parse(
  await readFile(
    new URL("./fixtures/migration-sha256-1.10.0.json", import.meta.url),
    "utf8",
  ),
);

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const options = { skip: process.env.AGENTPLAT_POSTGRES_TEST !== "1" };
const main = roomMigrationLedgers.rooms;
const releasedRoomFiles = Object.keys(historical.files)
  .filter((file) => /^\d{3}_.+\.up\.sql$/.test(file))
  .sort();
const roomHead = main.entries.length;

test("migration inventory lists every SQL pair in order and preserves released bytes", async () => {
  const packageFiles = (await readdir(migrationDirectory, { recursive: true }))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const registeredFiles = [];
  for (const ledger of Object.values(roomMigrationLedgers)) {
    const migrations = await loadRoomMigrations(ledger);
    assert.deepEqual(
      migrations.map(({ version }) => version),
      migrations.map((_, index) => index + 1),
    );
    assert.ok(migrations.every(({ destructiveDown }) => destructiveDown));
    for (const entry of ledger.entries) {
      if ("up" in entry) continue;
      const stem = roomMigrationFileStem(entry);
      registeredFiles.push(`${stem}.up.sql`, `${stem}.down.sql`);
    }
  }
  assert.deepEqual(registeredFiles.sort(), packageFiles);
  for (const [file, checksum] of Object.entries(historical.files)) {
    assert.equal(
      sha256(await readFile(migrationDirectory + file)),
      checksum,
      file,
    );
  }
  assert.equal(
    roomConversationMigrations[0].name,
    "actor_private_room_conversations_v1",
  );
  assert.equal(
    sha256(roomConversationMigrations[0].up),
    historical.actorConversations.up,
  );
  assert.equal(
    sha256(roomConversationMigrations[0].down),
    historical.actorConversations.down,
  );
  assert.equal(
    rollbackConfirmation("rooms"),
    rollbackConfirmation("rooms", roomHead),
  );
});

test("guide inventory matches the package registry", async () => {
  const guide = await readFile(migrationGuide, "utf8");
  assert.equal(
    guide,
    renderMigrationGuide(guide),
    "Regenerate the Room migration guide",
  );
});

test("migration check rejects an unknown capability before querying PostgreSQL", async () => {
  await assert.rejects(
    checkRoomPostgresMigrationReadiness(undefined, {
      capabilities: ["constructor"],
    }),
    /Unknown Room PostgreSQL migration capability/,
  );
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../dist/cli.js", import.meta.url)),
      "check",
      "constructor",
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 2, result.stderr);
});

for (const version of [18, 20]) {
  test(
    `upgrade from migration ${version} preserves historical ledger rows and Room data`,
    options,
    async () => {
      const pool = createPostgresPool();
      const schema = `rooms_upgrade_${randomUUID().replaceAll("-", "")}`;
      try {
        // Construct the starting ledger using the released file names and pinned bytes.
        const files = releasedRoomFiles.slice(0, version);
        const migrations = await Promise.all(
          files.map(async (file, index) => {
            const up = await readFile(migrationDirectory + file, "utf8");
            assert.equal(sha256(up), historical.files[file]);
            return { name: file.slice(0, -7), version: index + 1, up };
          }),
        );
        const before = await runPostgresMigrations(pool, {
          applicationId: "@agentplat/rooms-postgres",
          schema,
          createSchema: true,
          migrations,
        });
        assert.equal(before.currentVersion, version);
        await pool.query(
          `INSERT INTO "${schema}".rooms (tenant_id, id, title, goal, status, created_at, updated_at)
         VALUES ('synthetic', 'room', 'Existing room', 'Keep Room data', 'active', now(), now())`,
        );
        const present = await getMigrationStatus(pool, { schema });
        assert.deepEqual(
          present.pendingVersions,
          Array.from(
            { length: roomHead - version },
            (_, index) => version + index + 1,
          ),
        );
        assert.deepEqual(present.applied, before.applied);

        const after = await runMigrations(pool, { schema });
        assert.equal(after.currentVersion, roomHead);
        assert.deepEqual(after.applied.slice(0, version), before.applied);
        assert.deepEqual(
          after.applied
            .slice(0, releasedRoomFiles.length)
            .map(({ checksum }) => checksum),
          releasedRoomFiles.map((file) => historical.files[file]),
        );
        assert.deepEqual(
          (await pool.query(`SELECT title FROM "${schema}".rooms`)).rows,
          [{ title: "Existing room" }],
        );
        assert.deepEqual(await runMigrations(pool, { schema }), after);
      } finally {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await pool.end();
      }
    },
  );
}

test(
  "readiness checks only selected ledgers with a read-only connection and fails on drift",
  options,
  async () => {
    const pool = createPostgresPool();
    const reader = createPostgresPool({
      options: "-c default_transaction_read_only=on",
      max: 1,
    });
    const schema = `rooms_ready_${randomUUID().replaceAll("-", "")}`;
    const runners = {
      "actor-conversations": runRoomConversationMigrations,
      "memory-revisions": runMemoryRevisionMigrations,
      "planner-operations": runPlannerOperationsMigrations,
      "incremental-evidence": runIncrementalEvidenceMigrations,
      "room-followup": runRoomFollowupMigrations,
    };
    const capabilities = Object.keys(runners);
    try {
      const absent = await checkRoomPostgresMigrationReadiness(reader, {
        schema,
        capabilities,
      });
      assert.equal(absent.ready, false);
      assert.equal(absent.rooms.currentVersion, 0);
      assert.deepEqual(
        (await pool.query("SELECT to_regnamespace($1) AS name", [schema])).rows,
        [{ name: null }],
      );

      const mainStatus = await runMigrations(pool, {
        schema,
        createSchema: true,
      });
      assert.equal(
        (await checkRoomPostgresMigrationReadiness(reader, { schema })).ready,
        true,
      );

      const missing = await checkRoomPostgresMigrationReadiness(reader, {
        schema,
        capabilities,
      });
      assert.equal(missing.ready, false);
      assert.deepEqual(missing.rooms, mainStatus);
      for (const status of Object.values(missing.capabilities)) {
        assert.equal(status.currentVersion, 0);
        assert.deepEqual(status.pendingVersions, [1]);
      }
      const cli = (args) =>
        spawnSync(
          process.execPath,
          [fileURLToPath(new URL("../dist/cli.js", import.meta.url)), ...args],
          {
            env: { ...process.env, AGENTPLAT_DB_SCHEMA: schema },
            encoding: "utf8",
          },
        );
      const pendingCli = cli([
        "check",
        "actor-conversations",
        "memory-revisions",
      ]);
      assert.equal(pendingCli.status, 1, pendingCli.stderr);
      assert.equal(JSON.parse(pendingCli.stdout).ready, false);
      assert.deepEqual(JSON.parse(cli(["status"]).stdout), mainStatus);

      const installed = {};
      for (const [key, run] of Object.entries(runners)) {
        installed[key] = await run(pool, { schema });
      }
      const ready = await checkRoomPostgresMigrationReadiness(reader, {
        schema,
        capabilities,
      });
      assert.deepEqual(ready, {
        ready: true,
        rooms: mainStatus,
        capabilities: installed,
      });
      assert.equal(
        ready.capabilities["actor-conversations"].applied[0].checksum,
        historical.actorConversations.up,
      );
      assert.equal(
        ready.capabilities["memory-revisions"].applied[0].checksum,
        historical.files["memory-revisions/001_memory_revisions.up.sql"],
      );
      assert.equal(cli(["check", ...capabilities]).status, 0);

      await pool.query(
        `UPDATE "${schema}"._agentplat_migrations SET checksum = 'modified' WHERE application_id = $1`,
        [installed["actor-conversations"].applicationId],
      );
      await assert.rejects(
        checkRoomPostgresMigrationReadiness(reader, { schema, capabilities }),
        /actor-conversations migrations: Applied migration 1 differs from packaged SQL/,
      );
      assert.equal(
        (
          await checkRoomPostgresMigrationReadiness(reader, {
            schema,
            capabilities: ["memory-revisions"],
          })
        ).ready,
        true,
      );
    } finally {
      await reader.end();
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  },
);
