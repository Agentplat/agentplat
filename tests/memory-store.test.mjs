import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryMemoryStore } from "@agentplat/memory";

const sameTime = "2026-01-02T00:00:00.000Z";
const before = "2026-01-01T00:00:00.000Z";

test("Memory copies writes and reads, with opt-in exact retries and snapshot pages", async () => {
  const store = new InMemoryMemoryStore({ idempotentMessages: true });
  const session = {
    id: "s",
    tenantId: "t",
    agentId: "a",
    metadata: { title: "original" },
  };
  const savedSession = await store.createSession(session);
  session.metadata.title = "input changed";
  savedSession.metadata.title = "output changed";
  assert.equal((await store.getSession("t", "s")).metadata.title, "original");

  const message = (id, createdAt = sameTime) => ({
    id,
    tenantId: "t",
    sessionId: "s",
    role: "user",
    content: id,
    createdAt,
    metadata: { a: "original", b: "second" },
  });
  const input = message("z");
  const pending = store.appendMessage(input);
  input.metadata.a = "input changed";
  const saved = await pending;
  saved.metadata.a = "output changed";
  const retry = { ...message("z"), metadata: { b: "second", a: "original" } };
  const retries = await Promise.all([
    store.appendMessage(retry),
    store.appendMessage(retry),
  ]);
  assert.deepEqual(retries, [message("z"), message("z")]);
  await assert.rejects(store.appendMessage(input), { code: "CONFLICT" });
  await store.appendMessage(message("a"));
  await store.appendMessage(message("first", before));
  const page = await store.listMessagePage("t", "s", { limit: 2 });
  assert.deepEqual(
    page.messages.map(({ id }) => id),
    ["first", "z"],
  );
  await store.appendMessage(message("backfill", before));
  await store.appendMessage(message("new"));
  assert.deepEqual(
    await store.listMessagePage("t", "s", { limit: 2, after: page.nextCursor }),
    {
      messages: [message("a")],
    },
  );
  assert.deepEqual(
    (await store.listMessages("t", "s")).map(({ id }) => id),
    ["first", "backfill", "z", "a", "new"],
  );
  page.messages[1].metadata.a = "page changed";
  assert.deepEqual(await store.appendMessage(retry), message("z"));
});

test("Legacy message appends accept repeated IDs and tuple keys isolate sessions", async () => {
  const store = new InMemoryMemoryStore();
  await store.createSession({ id: "b:c", tenantId: "a", agentId: "agent" });
  await store.createSession({ id: "c", tenantId: "a:b", agentId: "agent" });
  const row = {
    id: "same",
    tenantId: "a",
    sessionId: "b:c",
    role: "user",
    content: "one",
    createdAt: sameTime,
  };
  await store.appendMessage(row);
  await store.appendMessage({ ...row, content: "two" });
  assert.deepEqual(
    (await store.listMessages("a", "b:c")).map(({ content }) => content),
    ["one", "two"],
  );
  assert.deepEqual(await store.listMessages("a:b", "c"), []);
});
