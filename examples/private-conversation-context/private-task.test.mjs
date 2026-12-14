import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";
import { createFixture } from "./fixture.mjs";
import { runPrivateTask } from "./private-task.mjs";

const denied = { code: "FORBIDDEN" };
const completed = { status: "completed", content: "Synthetic result." };

function run(fixture, task = fixture.inferenceTask) {
  return runPrivateTask(
    fixture.host,
    fixture.access,
    fixture.conversationId,
    task,
  );
}

async function capture(onDispatch) {
  const events = [];
  const fixture = await createFixture({
    recordOmissions: (entry) => events.push({ audit: entry }),
    onDispatch(destination, body) {
      events.push({ destination, body });
      return onDispatch?.(destination, body);
    },
  });
  return { events, ...fixture };
}

function project({ id, role, content }) {
  return { id, role, content };
}

test("each destination receives only approved task messages within its byte limit", async () => {
  const fixture = await capture();
  const {
    events,
    host,
    access,
    conversationId,
    inferenceTask,
    delegationTask,
    messages,
  } = fixture;
  const before = await host.conversations.read(access, conversationId);
  assert.ok(before.messages.length > 128);

  const inferenceReply = await run(fixture);
  const delegateReply = await run(fixture, delegationTask);
  assert.equal(events.length, 6);

  const expected = [
    {
      destination: "primary",
      task: inferenceTask,
      specific: messages.primaryOnly,
      history: before.messages.length,
    },
    {
      destination: "substitute",
      task: inferenceTask,
      specific: messages.substituteOnly,
      history: before.messages.length,
    },
    {
      destination: "delegate",
      task: delegationTask,
      specific: messages.delegateOnly,
      history: before.messages.length + 1,
    },
  ];
  for (const [
    index,
    { destination, task, specific, history },
  ] of expected.entries()) {
    const { audit } = events[index * 2];
    const dispatch = events[index * 2 + 1];
    assert.equal(dispatch.destination, destination);
    assert.deepEqual(JSON.parse(dispatch.body), {
      taskId: task.id,
      request: project(messages.request),
      references: [messages.current, specific, messages.shared].map(project),
    });
    const bytes = Buffer.byteLength(dispatch.body, "utf8");
    assert.ok(bytes <= task.maxBytes);
    assert.doesNotMatch(
      dispatch.body,
      /ARCHIVE_MARKER|OVERSIZE_MARKER|RECENT_UNRELATED|OTHER_AUDIENCE/,
    );
    assert.deepEqual(audit, {
      destination,
      includedMessages: 4,
      omittedMessages: history - 4,
      payloadBytes: bytes,
      maxBytes: task.maxBytes,
    });
  }
  const after = await host.conversations.read(access, conversationId);
  assert.deepEqual(after.messages, [
    ...before.messages,
    inferenceReply,
    delegateReply,
  ]);
  assert.equal(inferenceReply.authorId, inferenceTask.agentId);
  assert.equal(delegateReply.authorId, delegationTask.agentId);
  for (const reply of [inferenceReply, delegateReply]) {
    assert.equal(reply.replyTo, messages.request.id);
    assert.deepEqual(reply.references, [messages.current.id]);
  }
});

test("the cap counts UTF-8 and JSON overhead and fails closed on required context", async () => {
  const fixture = await capture(() => completed);
  const task = { ...fixture.inferenceTask, optionalReferences: [] };
  await run(fixture, task);
  const body = fixture.events[1].body;
  const bytes = Buffer.byteLength(body, "utf8");
  assert.ok(bytes > body.length);
  assert.ok(
    bytes >
      fixture.messages.request.content.length +
        fixture.messages.current.content.length,
  );

  await run(fixture, { ...task, maxBytes: bytes });
  assert.equal(fixture.events[3].body, body);
  assert.equal(fixture.events[2].audit.payloadBytes, bytes);
  await assert.rejects(run(fixture, { ...task, maxBytes: bytes - 1 }), {
    code: "VALIDATION_ERROR",
    message: "Required task context exceeds the byte limit",
  });
  assert.equal(fixture.events.length, 4);
});

test("foreign conversation and reference IDs never reach a destination", async () => {
  const fixture = await capture();
  const { events, host, access, conversationId, foreign, inferenceTask } =
    fixture;
  for (const other of foreign) {
    await assert.rejects(
      runPrivateTask(host, other.access, conversationId, inferenceTask),
      denied,
    );
    await assert.rejects(
      runPrivateTask(host, access, other.conversationId, inferenceTask),
      denied,
    );
    await assert.rejects(
      run(fixture, { ...inferenceTask, requiredReferences: [other.messageId] }),
      denied,
    );
    await assert.rejects(
      run(fixture, { ...inferenceTask, optionalReferences: [other.messageId] }),
      denied,
    );
  }
  assert.deepEqual(events, []);
});

test("denies dispatch after actor permission is revoked and after a required reference is withheld", async () => {
  const fixture = await capture();
  fixture.actorPermissions.delete("execute");
  await assert.rejects(run(fixture), denied);

  fixture.actorPermissions.add("execute");
  fixture.grants.delegate.delete(fixture.messages.current.id);
  await assert.rejects(run(fixture, fixture.delegationTask), denied);
  assert.deepEqual(fixture.events, []);
});

test("rebuilds substitute context after a reference grant is revoked mid-task", async () => {
  const fixture = await capture((destination) => {
    if (destination === "primary")
      fixture.grants.substitute.delete(fixture.messages.shared.id);
  });
  await run(fixture);
  const [primaryAudit, primary, substituteAudit, substitute] = fixture.events;
  assert.equal(primary.destination, "primary");
  assert.equal(substitute.destination, "substitute");
  assert.match(primary.body, /SHARED_NOTE/);
  assert.doesNotMatch(substitute.body, /PRIMARY_ONLY|SHARED_NOTE/);
  assert.deepEqual(JSON.parse(substitute.body).references, [
    project(fixture.messages.current),
    project(fixture.messages.substituteOnly),
  ]);
  assert.equal(
    substituteAudit.audit.omittedMessages,
    primaryAudit.audit.omittedMessages + 1,
  );
});

test("revoking read access during primary inference blocks substitution and persistence", async () => {
  const fixture = await capture(() => {
    fixture.actorPermissions.delete("read");
  });
  const { host, access, conversationId, events } = fixture;
  const before = await host.conversations.read(access, conversationId);
  await assert.rejects(run(fixture), denied);
  assert.equal(events.length, 2);
  assert.equal(events[1].destination, "primary");

  fixture.actorPermissions.add("read");
  assert.deepEqual(
    await host.conversations.read(access, conversationId),
    before,
  );
});

test("execute rejects a delegated result when execute permission is revoked in flight", async () => {
  const fixture = await capture(() => {
    fixture.actorPermissions.delete("execute");
  });
  const { host, access, conversationId, events } = fixture;
  const before = await host.conversations.read(access, conversationId);
  await assert.rejects(run(fixture, fixture.delegationTask), denied);
  assert.equal(events.length, 2);
  assert.equal(events[1].destination, "delegate");
  assert.deepEqual(
    await host.conversations.read(access, conversationId),
    before,
  );
});

test("a primary error does not authorize a substitute attempt", async () => {
  const fixture = await capture(() => {
    throw new Error("Synthetic primary error");
  });
  await assert.rejects(run(fixture), { message: "Synthetic primary error" });
  assert.equal(fixture.events.length, 2);
  assert.equal(fixture.events[1].destination, "primary");
});
