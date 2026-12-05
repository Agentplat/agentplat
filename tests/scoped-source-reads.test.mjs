import assert from "node:assert/strict";
import test from "node:test";
import {
  createReadOnlyBrowserAdapter,
  InMemoryToolRegistry,
  readBoundedResponseText,
  registerSourceReadTool,
  ScopedSourceReader,
} from "@agentplat/tools";

const scope = { tenantId: "tenant-a", actorId: "owner-a", agentId: "agent-a" };
const context = {
  tenantId: scope.tenantId,
  actor: { actorId: scope.actorId, actorType: "human" },
};
const address = { sourceId: "reference", resourceId: "example" };

test("scoped source reads require a current grant for the exact owner, agent and address", async () => {
  let calls = 0;
  const adapter = async () => {
    calls++;
    return { text: "abc" };
  };
  let grant = {
    scope,
    address,
    kind: "connector",
    adapter,
    target: "internal-target",
  };
  const read = new ScopedSourceReader(scope, {
    resolveGrant: async () => grant,
    now: () => new Date("2026-01-01T12:00:00Z"),
  });

  await assert.rejects(
    read.read({ ...context, tenantId: "tenant-b" }, address),
    /denied/,
  );
  await assert.rejects(
    read.read(
      { ...context, actor: { ...context.actor, actorId: "owner-b" } },
      address,
    ),
    /denied/,
  );
  await assert.rejects(
    read.read(context, { ...address, resourceId: "other" }),
    /denied/,
  );
  await assert.rejects(
    read.read(context, { ...address, resourceId: "../other" }),
    /Invalid/,
  );
  const current = grant;
  grant = { ...current, scope: { ...scope, agentId: "agent-b" } };
  await assert.rejects(read.read(context, address), /denied/);
  assert.equal(calls, 0);

  grant = current;
  assert.deepEqual(await read.read(context, address), {
    text: "abc",
    provenance: {
      ...scope,
      ...address,
      kind: "connector",
      observedAt: "2026-01-01T12:00:00.000Z",
      contentSha256:
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    },
  });
  grant = undefined;
  await assert.rejects(read.read(context, address), /denied/);
  assert.equal(calls, 1);
});

test("source tool hides adapter errors and rejects extra authority fields", async () => {
  const adapter = async () => {
    throw new Error("secret target");
  };
  const read = new ScopedSourceReader(scope, {
    resolveGrant: async () => ({
      scope,
      address,
      kind: "connector",
      adapter,
      target: "target",
    }),
  });
  const registry = new InMemoryToolRegistry();
  await registerSourceReadTool(registry, read);
  const { handler } = await registry.get("source_read");
  assert.deepEqual(
    await handler.invoke(
      { ...address, agentId: "agent-b" },
      { tenant: context },
    ),
    { ok: false, errorMessage: "Invalid source address" },
  );
  assert.deepEqual(await handler.invoke(address, { tenant: context }), {
    ok: false,
    errorMessage: "Source read failed",
  });
});

test("read deadlines abort the adapter and the response budget counts UTF-8 bytes", async () => {
  let aborted = false;
  const adapter = ({ signal }) =>
    new Promise((_, reject) => {
      signal.addEventListener(
        "abort",
        () => {
          aborted = true;
          reject(signal.reason);
        },
        { once: true },
      );
    });
  const read = new ScopedSourceReader(scope, {
    resolveGrant: async () => ({
      scope,
      address,
      kind: "connector",
      adapter,
      target: "target",
    }),
    timeoutMs: 30,
  });
  await assert.rejects(read.read(context, address), /timed out/);
  assert.equal(aborted, true);
  assert.equal(await readBoundedResponseText(new Response("á"), 2), "á");
  await assert.rejects(
    readBoundedResponseText(new Response("á"), 1),
    /too large/,
  );
});

test("browser fetch validates the granted target and disables HTTP redirects and credentials", async () => {
  const requests = [];
  const adapter = createReadOnlyBrowserAdapter({
    browser: {
      newContext() {
        throw new Error("Unexpected browser use");
      },
    },
    fetchPage: async (url, request) => {
      requests.push({ url: url.href, request });
      return new Response("hello", {
        headers: { "content-type": "text/plain" },
      });
    },
  });
  const signal = new AbortController().signal;
  const input = { scope, address, signal, maximumBytes: 64 };
  for (const target of [
    "file:///etc/hosts",
    "http://127.0.0.1/",
    "https://user@sample.invalid/",
    "https://sample.invalid/#fragment",
  ]) {
    await assert.rejects(
      adapter({ ...input, target }),
      /Invalid browser target/,
    );
  }
  assert.equal(requests.length, 0);
  assert.deepEqual(
    await adapter({ ...input, target: "https://sample.invalid/page" }),
    { text: "hello" },
  );
  assert.deepEqual(requests, [
    {
      url: "https://sample.invalid/page",
      request: {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        signal,
        headers: { accept: "text/html, text/plain" },
      },
    },
  ]);
});
