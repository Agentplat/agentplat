// Test fixture for rooms-restore.mjs. Uses only the databases in its disposable cluster.
import assert from "node:assert/strict";
import { ActorRoomConversations } from "@agentplat/rooms";
import {
  PostgresRoomConversationStore,
  getRoomConversationMigrationStatus,
  runRoomConversationMigrations,
} from "@agentplat/rooms-postgres";
import { runPrivateTask } from "../private-conversation-context/private-task.mjs";

const tenants = ["alpha", "beta"];
const actors = ["author", "reviewer", "owner"];
const marker = "withdrawn-synthetic-note";
const access = (tenantId, actorId = "author") => ({
  tenantId,
  actorId,
  roomId: "review",
});
const denied = { code: "FORBIDDEN" };

// All identifiers come from the fixture. The host chooses the role before
// invoking a repository. No client-supplied SQL or role selection is exposed.
async function scoped(pool, tenant, work) {
  assert.ok(tenants.includes(tenant));
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      tenant === "alpha" ? "SET LOCAL ROLE alpha" : "SET LOCAL ROLE beta",
    );
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function install(pool, schema, roles, shared) {
  await runRoomConversationMigrations(pool, { schema, createSchema: true });
  const table = `"${schema}".room_actor_conversations`;
  if (shared) {
    await pool.query(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
    await pool.query(`CREATE POLICY tenant_scope ON ${table}
      USING (tenant_id = current_user) WITH CHECK (tenant_id = current_user)`);
  }
  for (const role of roles) {
    await pool.query(`GRANT USAGE ON SCHEMA "${schema}" TO ${role}`);
    await pool.query(`GRANT SELECT, INSERT, UPDATE ON ${table} TO ${role}`);
  }
}

function conversations(pool, tenant, schema, canUse) {
  const store = new PostgresRoomConversationStore(
    {
      query: (sql, params) =>
        scoped(pool, tenant, (client) => client.query(sql, params)),
    },
    schema,
  );
  // Use the same identifiers across tenants to catch accidental cross-tenant reads.
  let sequence = 0;
  return new ActorRoomConversations(
    store,
    async (a) =>
      a.tenantId === tenant &&
      a.roomId === "review" &&
      actors.includes(a.actorId) &&
      canUse(a),
    { id: () => `item-${++sequence}` },
  );
}

async function assertIsolation(pool, schemaFor) {
  const backend = async () =>
    (await pool.query("SELECT pg_backend_pid() AS pid, current_user AS role"))
      .rows[0];
  const before = await backend();
  for (const tenant of tenants) {
    const other = tenant === "alpha" ? "beta" : "alpha";
    const table = `"${schemaFor(tenant)}".room_actor_conversations`;
    const visible = await scoped(pool, tenant, (c) =>
      c.query(`SELECT DISTINCT tenant_id FROM ${table}`),
    );
    assert.deepEqual(visible.rows, [{ tenant_id: tenant }]);
    if (schemaFor(tenant) === schemaFor(other)) {
      // Exercise the database policy without the repository tenant predicate.
      await assert.rejects(
        scoped(pool, tenant, (c) =>
          c.query(
            `INSERT INTO ${table} (tenant_id,room_id,conversation_id,actor_id,revision,document)
        VALUES ($1,'review','invalid','author',0,$2)`,
            [
              other,
              {
                schemaVersion: 1,
                tenantId: other,
                roomId: "review",
                id: "invalid",
                actorId: "author",
                revision: 0,
                messages: [],
              },
            ],
          ),
        ),
        { code: "42501" },
      );
    } else {
      await assert.rejects(
        scoped(pool, tenant, (c) =>
          c.query(
            `SELECT * FROM "${schemaFor(other)}".room_actor_conversations`,
          ),
        ),
        { code: "42501" },
      );
    }
    assert.deepEqual(await backend(), before);
  }
}

async function verifyActorBoundaries(api, tenant, id, messageId) {
  for (const actor of ["reviewer", "owner"]) {
    const a = access(tenant, actor);
    await assert.rejects(api.read(a, id), denied);
    await assert.rejects(api.context(a, id), denied);
    await assert.rejects(api.resolveReferences(a, id, [messageId]), denied);
    assert.deepEqual(await api.search(a, marker), []);
    assert.ok(
      !(await api.getRoomState(a)).conversations.some((c) => c.id === id),
    );
  }
}

// The withdrawal receipt lives in a different database from the backup.
// The fixture is quiescent while withdrawals are applied. No online cutover
// or deletion of immutable audit data is implied.
async function replay(pool, ledger, schema, interrupt = false) {
  const { rows } = await ledger.query(
    "SELECT tenant, room, actor, conversation FROM withdrawals",
  );
  assert.equal(rows.length, 1, "Missing independent withdrawal receipt");
  const receipt = rows[0];
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `DELETE FROM "${schema}".room_actor_conversations
      WHERE tenant_id=$1 AND room_id=$2 AND actor_id=$3 AND conversation_id=$4`,
      [receipt.tenant, receipt.room, receipt.actor, receipt.conversation],
    );
    if (interrupt) throw new Error("Simulated recovery interruption");
    const check = await client.query(
      `SELECT count(*)::int AS remaining FROM "${schema}".room_actor_conversations
      WHERE position($1 in document::text)>0`,
      [marker],
    );
    assert.equal(check.rows[0].remaining, 0);
    await client.query("COMMIT");
    return result.rowCount;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function exercise({ create, openPool, dump, restore, expire }, mode) {
  const shared = mode === "policies";
  const schemaFor = (t) => (shared ? "shared" : t);
  const schemas = [...new Set(tenants.map(schemaFor))];
  const pools = [];
  function database(name, backup) {
    create(name);
    if (backup) restore(backup, name);
    const pool = openPool(name);
    pools.push(pool);
    return pool;
  }
  try {
    const ledgerName = mode + "_ledger";
    create(ledgerName);
    const source = database(mode);
    const started = performance.now();
    for (const schema of schemas)
      await install(source, schema, shared ? tenants : [schema], shared);
    const migrationMs = Math.ceil(performance.now() - started);
    let id, messageId;
    for (const tenant of tenants) {
      const api = conversations(source, tenant, schemaFor(tenant), () => true);
      for (const actor of actors) {
        const a = access(tenant, actor);
        const doc = await api.create(a);
        const message = await api.append(a, doc.id, {
          content:
            tenant === "alpha" && actor === "author"
              ? marker
              : tenant + "-" + actor,
        });
        if (actor === "author") {
          if (tenant === "alpha") {
            id = doc.id;
            messageId = message.id;
          }
          assert.equal(doc.id, id);
          assert.equal(
            (await api.read(a, id)).messages[0].content,
            message.content,
          );
        }
      }
      await verifyActorBoundaries(api, tenant, id, messageId);
    }
    await assertIsolation(source, schemaFor);
    dump(mode);
    const a = access("alpha");
    const writer = openPool(ledgerName);
    try {
      await writer.query(
        "CREATE TABLE withdrawals (tenant text, room text, actor text, conversation text, PRIMARY KEY (tenant, room, actor, conversation))",
      );
      await writer.query("INSERT INTO withdrawals VALUES ($1,$2,$3,$4)", [
        a.tenantId,
        a.roomId,
        a.actorId,
        id,
      ]);
      assert.equal(await replay(source, writer, schemaFor("alpha")), 1);
    } finally {
      await writer.end();
    }
    // Reopen the independent receipt store after discarding the writing session.
    const ledger = openPool(ledgerName);
    pools.push(ledger);
    const restoreStarted = performance.now();
    const target = database(mode + "_restored", mode);
    const restoreMs = Math.ceil(performance.now() - restoreStarted);
    let ready = false;
    let sends = 0;
    const api = conversations(target, "alpha", schemaFor("alpha"), () => ready);
    const queued = (conversations = api, actor = a) =>
      runPrivateTask(
        {
          conversations,
          authorizeDispatch: async () => new Set([messageId]),
          recordOmissions: () => {},
          send: {
            delegate: async () => {
              sends++;
              return { status: "completed", content: "Synthetic" };
            },
          },
        },
        actor,
        id,
        {
          id: "queued",
          route: "delegation",
          agentId: "assistant",
          requestId: messageId,
          requiredReferences: [],
          optionalReferences: [],
          maxBytes: 512,
        },
      );
    const remaining = async () =>
      (
        await target.query(
          `SELECT count(*)::int AS n FROM "${schemaFor("alpha")}".room_actor_conversations WHERE position($1 in document::text)>0`,
          [marker],
        )
      ).rows[0].n;
    assert.equal(await remaining(), 1);
    await assert.rejects(queued(), denied);
    await assert.rejects(api.search(a, marker), denied);
    await assert.rejects(
      replay(target, { query: async () => ({ rows: [] }) }, schemaFor("alpha")),
      /Missing independent withdrawal receipt/,
    );
    await assert.rejects(queued(), denied);
    await assert.rejects(
      replay(target, ledger, schemaFor("alpha"), true),
      /recovery interruption/,
    );
    assert.equal(await remaining(), 1);
    await assert.rejects(queued(), denied);
    const withdrawn = await replay(target, ledger, schemaFor("alpha"));
    assert.equal(withdrawn, 1);
    assert.equal(await replay(target, ledger, schemaFor("alpha")), 0);
    await assertIsolation(target, schemaFor);
    ready = true;
    await assert.rejects(queued(), denied);
    await assert.rejects(api.read(a, id), denied);
    assert.deepEqual(await api.search(a, marker), []);
    assert.deepEqual((await api.getRoomState(a)).conversations, []);
    assert.equal(sends, 0);
    // Exercise a real remaining conversation: losing membership while work is
    // running must prevent a late answer from becoming part of its history.
    let enabled = true;
    const retained = conversations(
      target,
      "beta",
      schemaFor("beta"),
      () => enabled,
    );
    const b = access("beta");
    const before = await retained.read(b, id);
    await assert.rejects(
      retained.execute(b, id, { agentId: "assistant" }, async () => {
        enabled = false;
        return "discard this late response";
      }),
      denied,
    );
    await assert.rejects(retained.getRoomState(b), denied);
    await assert.rejects(
      retained.append(b, id, { content: "late write" }),
      denied,
    );
    enabled = true;
    const after = await retained.read(b, id);
    assert.deepEqual(after, before);
    dump(mode + "_restored");
    const clean = database(mode + "_clean", mode + "_restored");
    for (const schema of schemas) {
      const status = await getRoomConversationMigrationStatus(clean, {
        schema,
      });
      assert.equal(status.currentVersion, 1);
      assert.deepEqual(status.pendingVersions, []);
    }
    await assertIsolation(clean, schemaFor);
    let retainedCount = 0;
    for (const tenant of tenants) {
      const reader = conversations(
        clean,
        tenant,
        schemaFor(tenant),
        () => true,
      );
      for (const actor of actors) {
        const docs = await reader.list(access(tenant, actor));
        if (tenant === "alpha" && actor === "author")
          assert.deepEqual(docs, []);
        else {
          assert.equal(docs.length, 1);
          retainedCount += docs.length;
          assert.equal(docs[0].messages[0].content, tenant + "-" + actor);
        }
      }
    }
    // The same identifiers still work for a permitted queued job in beta.
    const retention = await expire(mode, ledger);
    await assert.rejects(queued(), denied);
    const staleDispatches = sends;
    assert.equal(staleDispatches, 0);
    const control = conversations(clean, "beta", schemaFor("beta"), () => true);
    await queued(control, b);
    assert.equal(sends, 1);
    assert.equal((await control.read(b, id)).revision, before.revision + 1);
    return {
      mode,
      schemas: schemas.length,
      migrationMs,
      restoreMs,
      lateWrites: after.revision - before.revision,
      withdrawn,
      retained: retainedCount,
      staleDispatches,
      authorizedDispatches: sends - staleDispatches,
      retention,
    };
  } finally {
    await Promise.all(pools.map((pool) => pool.end()));
  }
}

export async function verifyPrivateRecovery(cluster) {
  const admin = cluster.openPool("postgres");
  try {
    await admin.query("CREATE ROLE alpha NOLOGIN; CREATE ROLE beta NOLOGIN");
  } finally {
    await admin.end();
  }
  return [
    await exercise(cluster, "policies"),
    await exercise(cluster, "schemas"),
  ];
}
