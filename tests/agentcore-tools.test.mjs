import assert from "node:assert/strict";
import test from "node:test";
import {
  createAgentCoreBrowserReadAdapter,
  InMemoryToolRegistry,
  registerAgentCoreCodeTool,
  ScopedSourceReader,
} from "@agentplat/tools";

const scope = { tenantId: "tenant-a", actorId: "owner-a", agentId: "agent-a" };
const tenant = { tenantId: scope.tenantId, actor: { actorId: scope.actorId } };
const script = { language: "python", code: "print(6 * 7)" };

test("code execution authorizes the exact script and closes each fresh session", async () => {
  const registry = new InMemoryToolRegistry();
  const approved = [];
  const stopped = [];
  const invoked = [];
  let started = 0;
  await registerAgentCoreCodeTool(registry, {
    scope,
    async authorize(verifiedScope, input) {
      assert.deepEqual(verifiedScope, scope);
      approved.push(input);
      return input.code === script.code;
    },
    async start() {
      const session = ++started;
      return {
        async *execute(input) {
          invoked.push({ session, input });
          yield "42";
        },
        async stop() {
          stopped.push(session);
        },
      };
    },
  });

  const { handler } = await registry.get("run_script");
  assert.deepEqual(await handler.invoke(script, { tenant }), {
    ok: true,
    value: { output: "42" },
  });
  assert.equal(
    (
      await handler.invoke(script, {
        tenant: { ...tenant, actor: { actorId: "owner-b" } },
      })
    ).ok,
    false,
  );
  assert.equal(
    (await handler.invoke({ ...script, sessionId: "untrusted" }, { tenant }))
      .ok,
    false,
  );
  assert.equal(
    (await handler.invoke({ ...script, code: "print(0)" }, { tenant })).ok,
    false,
  );
  assert.equal((await handler.invoke(script, { tenant })).ok, true);
  assert.deepEqual(approved, [script, { ...script, code: "print(0)" }, script]);
  assert.deepEqual(
    invoked.map(({ session }) => session),
    [1, 2],
  );
  assert.deepEqual(stopped, [1, 2]);
});

test("oversized output fails closed and stops the interpreter", async () => {
  const registry = new InMemoryToolRegistry();
  let stopped = false;
  await registerAgentCoreCodeTool(registry, {
    scope,
    authorize: async () => true,
    start: async () => ({
      async *execute() {
        yield "é".repeat(32_769);
      },
      async stop() {
        stopped = true;
      },
    }),
  });
  const { handler } = await registry.get("run_script");
  assert.deepEqual(await handler.invoke(script, { tenant }), {
    ok: false,
    errorMessage: "Script execution failed",
  });
  assert.equal(stopped, true);
});

test("granted HTML uses a disposable offline Browser without exposing credentials", async () => {
  const target = "https://example.test/document";
  const address = { sourceId: "web", resourceId: "document" };
  const calls = [];
  let intercept;
  const adapter = createAgentCoreBrowserReadAdapter({
    async fetchPage(url, init) {
      assert.equal(String(url), target);
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "omit");
      calls.push("fetch");
      return new Response("<p>Public evidence</p>", {
        headers: { "content-type": "text/html" },
      });
    },
    async start() {
      calls.push("start");
      return {
        browser: {
          async newContext(options) {
            assert.equal(options.offline, true);
            assert.equal(options.javaScriptEnabled, false);
            return {
              async route(pattern, handler) {
                assert.equal(pattern, "**/*");
                intercept = handler;
              },
              async newPage() {
                return {
                  async goto(url) {
                    await intercept({
                      request: () => ({
                        url: () => url,
                        method: () => "GET",
                        isNavigationRequest: () => true,
                      }),
                      async abort() {
                        assert.fail("authorized local document was blocked");
                      },
                      async fulfill({ body }) {
                        assert.equal(body, "<p>Public evidence</p>");
                      },
                    });
                  },
                  locator: () => ({ innerText: async () => "Public evidence" }),
                };
              },
              async close() {
                calls.push("close");
              },
            };
          },
        },
        async stop() {
          calls.push("stop");
        },
      };
    },
  });
  const reader = new ScopedSourceReader(scope, {
    resolveGrant: async () => ({
      scope,
      address,
      target,
      kind: "browser",
      adapter,
    }),
  });
  assert.equal((await reader.read(tenant, address)).text, "Public evidence");
  assert.deepEqual(calls, ["fetch", "start", "close", "stop"]);
  await assert.rejects(
    reader.read({ ...tenant, tenantId: "tenant-b" }, address),
    /denied/,
  );
  assert.equal(calls.length, 4);
});

test("cancelling an executing script reports an unknown effect outcome and stops the session", async () => {
  const registry = new InMemoryToolRegistry();
  const cancellation = new AbortController();
  let stopped = false;
  await registerAgentCoreCodeTool(registry, {
    scope,
    authorize: async () => true,
    start: async () => ({
      async *execute(_script, signal) {
        cancellation.abort();
        signal.throwIfAborted();
      },
      async stop() {
        stopped = true;
      },
    }),
  });
  const { handler } = await registry.get("run_script");
  const result = await handler.invoke(script, {
    tenant,
    signal: cancellation.signal,
  });
  assert.equal(result.ok, false);
  assert.equal(result.effectStatus, "indeterminate");
  assert.equal(stopped, true);
});
