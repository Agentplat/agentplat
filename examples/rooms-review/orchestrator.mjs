import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createReviewApp } from "./review.mjs";

// A stand-in for an application's pre-existing durable workflow. It owns the
// host step and its reversible local output. Agent Rooms owns the review.
export function openPurchaseWorkflow(filename, review) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS purchase_workflow (
      id TEXT PRIMARY KEY,
      stage TEXT NOT NULL,
      room_id TEXT NOT NULL,
      decision_id TEXT,
      applied_cap INTEGER
    ) STRICT;
  `);
  const get = db.prepare("SELECT * FROM purchase_workflow WHERE id = 'purchase-014'");
  const start = db.prepare(`
    INSERT OR IGNORE INTO purchase_workflow (id, stage, room_id)
    VALUES ('purchase-014', 'awaiting_review', ?)
  `);
  const apply = db.prepare(`
    UPDATE purchase_workflow
    SET stage = 'applied', decision_id = ?, applied_cap = ?
    WHERE id = 'purchase-014' AND stage = 'awaiting_review' AND room_id = ?
  `);
  const rollback = db.prepare(`
    UPDATE purchase_workflow SET stage = 'rolled_back', applied_cap = NULL
    WHERE id = 'purchase-014' AND stage IN ('awaiting_review', 'applied')
  `);
  return {
    async start() {
      const view = await review.get("purchase");
      start.run(view.roomId);
      return get.get();
    },
    async resume() {
      const workflow = get.get();
      if (!workflow || workflow.stage !== "awaiting_review") return workflow;
      const view = await review.get("purchase");
      const current = view.revisions.at(-1);
      const approval = current.artifactApproval;
      if (current.source.revision === view.source.revision && !view.source.withdrawnAt
        && approval.status === "approved" && approval.roomId === workflow.room_id
        && approval.targetId === view.artifactId && approval.targetVersion === current.version) {
        apply.run(approval.id, current.requirement, view.roomId);
      }
      return get.get();
    },
    rollback() {
      rollback.run();
      return get.get();
    },
    close: () => db.close(),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, workflowFile, roomFile] = process.argv.slice(2);
  if (!["start", "resume", "rollback"].includes(command) || !workflowFile || !roomFile) {
    console.error("Usage: node orchestrator.mjs start|resume|rollback HOST_DB ROOM_DB");
    process.exitCode = 1;
  } else {
    const review = createReviewApp(roomFile);
    const workflow = openPurchaseWorkflow(workflowFile, review);
    try {
      console.log(JSON.stringify(await workflow[command]() ?? null, null, 2));
    } finally {
      workflow.close();
      review.close();
    }
  }
}
