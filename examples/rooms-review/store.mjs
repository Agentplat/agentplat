import { DatabaseSync } from "node:sqlite";
import { InMemoryRoomRepository } from "@agentplat/rooms";

// Replay only the Room repository writes used by this example. RoomService owns
// their semantics. A failed command discards the entire transient repository.
const writes = new Set([
  "insertRoom", "updateRoom", "insertParticipant", "addRoomParticipant",
  "insertMessage", "insertMessageIfAbsent", "insertTask", "updateTask",
  "insertArtifact", "updateArtifact", "insertArtifactVersion", "insertApproval",
  "updateApproval", "insertMemory", "insertContextSnapshot", "insertRun",
  "updateRun", "appendEvent",
]);

async function restore(journal, tenantId) {
  const repository = new InMemoryRoomRepository();
  await repository.transaction(tenantId, async (transaction) => {
    for (const [method, args] of journal) {
      if (!writes.has(method)) throw new Error("Unsupported Room journal entry");
      await transaction[method](...args);
    }
  });
  return repository;
}

function record(repository, journal) {
  const transact = repository.transaction.bind(repository);
  repository.transaction = (tenantId, work) => transact(tenantId, async (transaction) => {
    const entries = [];
    const result = await work(new Proxy(transaction, {
      get(target, method) {
        const member = target[method];
        if (typeof member !== "function") return member;
        if (!writes.has(method)) {
          if (method.startsWith("get") || method.startsWith("list")) return member.bind(target);
          throw new Error(`This demo cannot persist the Room operation ${String(method)}`);
        }
        return async (...args) => {
          const result = await member.apply(target, args);
          entries.push([method, structuredClone(args)]);
          return result;
        };
      },
    }));
    journal.push(...entries);
    return result;
  });
}

export class ReviewError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function openStore(filename, tenantId) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS review_cases (
      id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL,
      document TEXT NOT NULL
    ) STRICT;
  `);
  const read = db.prepare("SELECT revision, document FROM review_cases WHERE id = ?");
  const create = db.prepare("INSERT OR IGNORE INTO review_cases VALUES (?, 1, ?)");
  const update = db.prepare(
    "UPDATE review_cases SET document = ?, revision = revision + 1 WHERE id = ? AND revision = ?",
  );
  function conflict() {
    return new ReviewError(409, "This case changed. Review the latest snapshot before deciding.");
  }
  return {
    async load(id) {
      const row = read.get(id);
      const { journal, local } = row ? JSON.parse(row.document) : { journal: [], local: {} };
      const repository = await restore(journal, tenantId);
      record(repository, journal);
      return { repository, journal, local, revision: row?.revision ?? 0 };
    },
    commit(id, snapshot) {
      const { journal, local, revision } = snapshot;
      const document = JSON.stringify({ journal, local });
      const result = revision === 0
        ? create.run(id, document)
        : update.run(document, id, revision);
      if (result.changes !== 1) throw conflict();
      return revision + 1;
    },
    conflict,
    close: () => db.close(),
  };
}
