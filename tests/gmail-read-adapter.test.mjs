import assert from "node:assert/strict";
import test from "node:test";
import {
  createGmailReadAdapter,
  GMAIL_READ_ONLY_SCOPE,
} from "@agentplat/tools";

const scope = { tenantId: "tenant-a", actorId: "person-a", agentId: "agent-a" };
const address = { sourceId: "personal-mail", resourceId: "delivery-note" };
const input = {
  scope,
  address,
  target: "message_a",
  signal: new AbortController().signal,
  maximumBytes: 4096,
};
const credential = {
  purpose: "personal-mail",
  tenantId: scope.tenantId,
  userId: scope.actorId,
  agentId: scope.agentId,
  sourceId: address.sourceId,
  accessToken: "synthetic-test-token",
  scopes: [GMAIL_READ_ONLY_SCOPE],
  personalMailbox: "person@example.invalid",
  agentMailbox: "agent@example.invalid",
};

test("verifies the Gmail profile and reads only the pinned message with GET", async () => {
  const requests = [];
  const adapter = createGmailReadAdapter({
    async resolveCredential(entry) {
      assert.deepEqual(entry, {
        scope,
        sourceId: address.sourceId,
        signal: input.signal,
      });
      return credential;
    },
    async fetchMail(url, options) {
      requests.push(url.pathname);
      assert.equal(url.origin, "https://gmail.googleapis.com");
      assert.equal(options.method, "GET");
      assert.equal(options.redirect, "error");
      assert.equal(options.credentials, "omit");
      assert.equal(options.signal, input.signal);
      assert.equal(
        options.headers.authorization,
        "Bearer synthetic-test-token",
      );
      if (url.pathname.endsWith("/profile")) {
        assert.equal(url.searchParams.get("fields"), "emailAddress");
        return Response.json({ emailAddress: " Person@Example.Invalid " });
      }
      assert.equal(
        url.searchParams.get("fields"),
        "id,snippet,payload(headers)",
      );
      return Response.json({
        id: input.target,
        snippet: "Window moved.",
        payload: { headers: [null, { name: "SUBJECT", value: "Delivery" }] },
      });
    },
  });
  assert.deepEqual(await adapter(input), { text: "Delivery\nWindow moved." });
  assert.deepEqual(requests, [
    "/gmail/v1/users/me/profile",
    "/gmail/v1/users/me/messages/message_a",
  ]);
});

test("does not request the profile for mismatched bindings or extra OAuth scopes", async () => {
  for (const invalid of [
    undefined,
    { ...credential, tenantId: "other" },
    { ...credential, userId: "other" },
    { ...credential, agentId: "other" },
    { ...credential, sourceId: "other" },
    { ...credential, purpose: "agent-mailbox" },
    { ...credential, personalMailbox: " AGENT@example.invalid " },
    { ...credential, scopes: [GMAIL_READ_ONLY_SCOPE, "write"] },
  ]) {
    const adapter = createGmailReadAdapter({
      resolveCredential: async () => invalid,
      fetchMail: () => assert.fail("an invalid credential reached the network"),
    });
    await assert.rejects(
      adapter(input),
      /Personal mail connection unavailable|Invalid mailbox binding/,
    );
  }
});

test("rejects non-message paths and a profile mismatch before loading a message", async () => {
  let resolutions = 0;
  const requests = [];
  const adapter = createGmailReadAdapter({
    async resolveCredential() {
      resolutions++;
      return credential;
    },
    async fetchMail(url) {
      requests.push(url.pathname);
      return Response.json({ emailAddress: credential.agentMailbox });
    },
  });
  await assert.rejects(
    adapter({ ...input, target: "../messages" }),
    /Invalid message identifier/,
  );
  assert.equal(resolutions, 0);
  await assert.rejects(adapter(input), /Personal mail account mismatch/);
  assert.deepEqual(requests, ["/gmail/v1/users/me/profile"]);
});

test("rejects mismatched message IDs and oversized responses", async () => {
  let id = "wrong";
  const adapter = createGmailReadAdapter({
    resolveCredential: async () => credential,
    async fetchMail(url) {
      if (url.pathname.endsWith("/profile")) {
        return Response.json({ emailAddress: credential.personalMailbox });
      }
      return Response.json({ id, snippet: "x".repeat(110) });
    },
  });
  await assert.rejects(adapter(input), /Invalid personal mail response/);
  id = input.target;
  await assert.rejects(adapter({ ...input, maximumBytes: 96 }), /too large/);
});
