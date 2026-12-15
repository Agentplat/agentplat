import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { RoomService } from "@agentplat/rooms";
import {
  createPostgresPool,
  PostgresRoomRepository,
  runMigrations,
} from "../dist/index.js";

for (const separate of [false, true]) {
  test(
    `one pooled connection preserves Room isolation after rollback (${separate ? "separate schemas" : "shared schema"})`,
    { skip: process.env.AGENTPLAT_POSTGRES_TEST !== "1" },
    async () => {
      const pool = createPostgresPool({
        max: 1,
        connectionTimeoutMillis: 5000,
      });
      const prefix = "reuse_" + randomUUID().replaceAll("-", "");
      const schemas = separate ? [prefix + "_a", prefix + "_b"] : [prefix];
      const backend = async () =>
        (await pool.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      try {
        const pid = await backend();
        for (const schema of schemas)
          await runMigrations(pool, { schema, createSchema: true });
        const contexts = [];
        for (const [i, tenant] of ["alpha", "beta"].entries()) {
          const repository = new PostgresRoomRepository(pool, {
            schema: separate ? schemas[i] : schemas[0],
          });
          const service = new RoomService({ repository });
          await service.createRoom(tenant, {
            id: "same",
            title: tenant,
            goal: "Review",
          });
          await service.sendMessage(tenant, "same", {
            id: "same-message",
            role: "human",
            content: tenant,
          });
          contexts.push({ repository, service, tenant });
        }
        for (const { repository, service, tenant } of contexts) {
          const other = tenant === "alpha" ? "beta" : "alpha";
          await assert.rejects(
            repository.transaction(tenant, (tx) => tx.getRoom(other, "same")),
            { code: "FORBIDDEN" },
          );
          await assert.rejects(
            repository.transaction(tenant, async (tx) => {
              const row = await tx.getRoom(tenant, "same");
              await tx.updateRoom({ ...row, title: "rolled back" });
              throw new Error("simulated interruption");
            }),
            /simulated interruption/,
          );
          assert.deepEqual(
            (await service.listRooms(tenant)).map((r) => r.title),
            [tenant],
          );
        }
        // Interleave requests through the same physical connection after both
        // failed transactions. Identical Room and message IDs must remain scoped.
        await Promise.all(
          Array.from({ length: 20 }, async (_, i) => {
            const { service, tenant } = contexts[i % 2];
            const state = await service.getRoomState(tenant, "same");
            assert.equal(state.room.title, tenant);
            assert.deepEqual(
              state.messages.map((m) => m.content),
              [tenant],
            );
            assert.ok(state.events.every((e) => e.tenantId === tenant));
          }),
        );
        assert.equal(await backend(), pid);
      } finally {
        try {
          for (const schema of schemas)
            await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        } finally {
          await pool.end();
        }
      }
    },
  );
}
