import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { unlink, readFile } from "node:fs/promises";

// Only the disposable cluster supplies these two paths. The rehearsal uses a
// single custodian and no concurrent writers.
export async function rehearseExpiry(archive, replacement, ledger) {
  const fingerprint = async (file) =>
    createHash("sha256")
      .update(await readFile(file))
      .digest("hex");
  assert.match(
    archive,
    /^\/tmp\/agentplat-restore-[a-zA-Z0-9]+\/(policies|schemas)\.dump$/,
  );
  assert.equal(replacement, archive.replace(/\.dump$/, "_restored.dump"));
  const seal = await fingerprint(archive);
  const next = await fingerprint(replacement);
  assert.notEqual(seal, next);
  await ledger.query(`CREATE TABLE retention_events (
    seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    digest text NOT NULL, event text NOT NULL, actor text NOT NULL,
    at_ms bigint NOT NULL, until_ms bigint
  )`);
  async function record(event, actor, now, until = null) {
    await ledger.query(
      "INSERT INTO retention_events(digest,event,actor,at_ms,until_ms) VALUES($1,$2,$3,$4,$5)",
      [seal, event, actor, now, until],
    );
  }
  const events = async () =>
    (
      await ledger.query(
        "SELECT * FROM retention_events WHERE digest=$1 ORDER BY seq",
        [seal],
      )
    ).rows;

  // Logical times model a hold extending beyond the normal expiry. A hold
  // protects the old backup only. It never re-enables the withdrawn conversation.
  await record("sealed", "backup-worker", 0, 100);
  await record("hold", "custodian", 20, 200);
  const prefix = await events();
  async function expire(now, actor, interrupt = false) {
    if (actor !== "backup-worker") throw new Error("Unauthorized expiry");
    const history = await events();
    assert.equal(history[0]?.event, "sealed");
    if (history.at(-1).event === "expired") return "already expired";
    if (now < Number(history[0].until_ms)) return "retained";
    if (history.some((e) => e.event === "hold" && now < Number(e.until_ms)))
      return "held";
    assert.equal(await fingerprint(replacement), next);
    if (history.at(-1).event !== "expiring") {
      assert.equal(await fingerprint(archive), seal);
      await record("expiring", actor, now);
    }
    try {
      assert.equal(await fingerprint(archive), seal);
      await unlink(archive);
    } catch (error) {
      if (error.code !== "ENOENT" || history.at(-1).event !== "expiring")
        throw error;
    }
    if (interrupt) throw new Error("Interrupted after removing the file");
    await record("expired", actor, now);
    return "expired";
  }
  assert.equal(await expire(99, "backup-worker"), "retained");
  assert.equal(await expire(100, "backup-worker"), "held");
  assert.equal(await expire(199, "backup-worker"), "held");
  await assert.rejects(expire(200, "reader"), /Unauthorized/);
  assert.equal(await fingerprint(archive), seal);
  await assert.rejects(expire(200, "backup-worker", true), /Interrupted/);
  assert.equal(await expire(200, "backup-worker"), "expired");
  assert.equal(await expire(201, "backup-worker"), "already expired");
  await assert.rejects(readFile(archive), { code: "ENOENT" });
  assert.equal(await fingerprint(replacement), next);
  const final = await events();
  assert.deepEqual(final.slice(0, 2), prefix);
  assert.deepEqual(
    final.map((row) => row.event),
    ["sealed", "hold", "expiring", "expired"],
  );
  return final.map((row) => row.event);
}
