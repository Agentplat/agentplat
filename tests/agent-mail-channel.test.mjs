import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { AgentMailChannel, LocalMailTransport, SqliteMailChannelStore } from "../packages/rooms/dist/mail-channel.js";

const access = { tenantId: "tenant-a", actorId: "owner-a", roomId: "room-a", agentId: "agent-a", topicId: "topic-a" };
const owner = "owner-a@example.test";
const domain = "agents.example.test";
const later = { ...access, topicId: "topic-b" };

function fixture(t, makeTransport = local => local) {
  const database = new DatabaseSync(":memory:");
  t.after(() => database.close());
  const store = new SqliteMailChannelStore(database);
  const local = new LocalMailTransport(store);
  const service = new AgentMailChannel(store, makeTransport(local), {
    domain,
    addresses: { size: 1, localPart: () => "example" },
    ownerAddress: async () => owner,
    authorizeSend: async () => true,
    authorizeTopic: async () => true,
  });
  return { service, local };
}

const notice = (requestId, purpose) => ({ requestId, to: owner, subject: "Test notice", text: "Test body", purpose });

test("address reservation rolls back a competing tenant and persists across retries", async t => {
  const { service } = fixture(t);
  const other = { ...access, tenantId: "tenant-b", roomId: "room-b", actorId: "owner-b" };
  const [first, second] = await Promise.allSettled([service.provision(access), service.provision(other)]);
  assert.deepEqual(first, { status: "fulfilled", value: "example@" + domain });
  assert.equal(second.status, "rejected");
  assert.match(second.reason.message, /pool exhausted/);
  assert.equal(await service.provision(access), first.value);
  assert.equal(service.lookupRecipient(first.value).tenantId, access.tenantId);
});

test("wire aliases correlate after delivery, with ambiguous references kept unfiled", async t => {
  let index = 0;
  let failBeforeCommit = true;
  const { service, local } = fixture(t, transport => ({
    async send(message, id) {
      const prior = transport.delivered(owner).find(delivery => delivery.message.text === message.text &&
        delivery.message.subject === message.subject && delivery.message.from === message.from &&
        delivery.message.references.includes(id));
      const wireId = prior?.receipt.messageId ?? "<wire-" + (++index) + "@provider.example.test>";
      const receipt = await transport.send({ ...message, messageId: wireId, references: [...message.references, id] }, id);
      if (failBeforeCommit) {
        failBeforeCommit = false;
        throw new Error("acceptance acknowledgment lost");
      }
      return receipt;
    },
  }));
  await service.provision(access);
  await assert.rejects(service.send(access, notice("one", "ask")), /acknowledgment lost/);
  const pending = local.delivered(owner)[0].message;
  const child = local.reply(pending, "Reply with attachment", {
    attachments: [{ filename: "file.txt", contentType: "text/plain", base64: "YQ==" }],
  });
  assert.equal(service.acceptInbound(child).status, "accepted");
  assert.deepEqual(await service.ownerReplies(access), []);
  assert.equal((await service.send(access, notice("one", "ask"))).messageId, pending.messageId);
  assert.equal((await service.ownerReplies(access))[0].attachments[0].filename, "file.txt");

  const next = await service.send(later, notice("two", "report"));
  const nextMessage = local.delivered(owner).find(({ receipt }) => receipt.messageId === next.messageId).message;
  const mixed = local.reply(nextMessage, "Ambiguous reply", { references: [pending.messageId, next.messageId] });
  const result = service.acceptInbound(mixed);
  assert.deepEqual(await service.ownerReplies(later), []);
  assert.equal((await service.reviewInbox(access))[0].id, result.entryId);
  await service.fileInbound(later, result.entryId);
  assert.equal((await service.ownerReplies(later))[0].text, mixed.text);
  assert.equal((await service.ownerReplies(later))[0].purpose, undefined);
  await assert.rejects(service.fileInbound(access, result.entryId), /another topic/);
});

test("an unsafe or unverified inbound never supplies owner authority or blocks a clean delivery", async t => {
  const { service, local } = fixture(t);
  await service.provision(access);
  await service.send(access, notice("one", "ask"));
  const original = local.delivered()[0].message;
  const reply = local.reply(original, "Answer");
  assert.equal(service.acceptInbound({ ...reply, senderVerdict: "unverified" }).status, "quarantined");
  assert.equal(service.acceptInbound({ ...reply, deliveryId: "unsafe", contentVerdict: "quarantine" }).status, "quarantined");
  assert.deepEqual(await service.reviewInbox(access), []);
  assert.equal(service.acceptInbound({ ...reply, deliveryId: "clean" }).status, "accepted");
  assert.equal((await service.ownerReplies(access))[0].instructionAuthority, "confirmation-required");
  await assert.rejects(service.send(later, { ...notice("two", "ask"), replyTo: "foreign-entry" }), /topic and recipient/);
});

test("actionable inbound is delivered parent-first until the application acknowledges it", async t => {
  const { service, local } = fixture(t);
  const address = await service.provision(access);
  const otherAccess = { ...access, actorId: "someone-else" };
  await service.send(access, notice("one", "ask"));
  const original = local.delivered(owner)[0].message;
  const parent = local.reply(original, "Parent", { receivedAt: "2026-12-04T10:03:00.000Z" });
  const child = local.reply(original, "Child", {
    inReplyTo: parent.messageId, receivedAt: "2026-12-04T10:02:00.000Z",
  });
  const { entryId: childId } = service.acceptInbound(child);
  assert.deepEqual(await service.pendingInbound(access), []);
  await assert.rejects(service.completeInbound(access, childId), /awaiting correlation/);
  const { entryId: parentId } = service.acceptInbound(parent);
  const unfiled = local.reply(original, "Unfiled third party", {
    from: "unknown@example.test", envelopeRecipient: address, inReplyTo: undefined, references: [],
  });
  service.acceptInbound(unfiled);
  const entryIds = routes => routes.map(entry => entry.message.id);
  assert.deepEqual(entryIds(await service.pendingInbound(access, 1)), [parentId]);
  assert.deepEqual(entryIds(await service.pendingInbound(access)), [parentId, childId]);
  assert.deepEqual(entryIds(await service.pendingInbound(access)), [parentId, childId]);
  await assert.rejects(service.pendingInbound(otherAccess), /access denied/);
  await assert.rejects(service.completeInbound(otherAccess, parentId), /access denied/);
  await service.completeInbound(access, parentId);
  assert.deepEqual(entryIds(await service.pendingInbound(access)), [childId]);
  await service.completeInbound(access, childId);
  await service.completeInbound(access, childId);
  assert.equal(service.acceptInbound({ ...child, deliveryId: "redelivery" }).entryId, childId);
  assert.deepEqual(await service.pendingInbound(access), []);
  assert.equal((await service.ownerReplies(access)).length, 2);
});
