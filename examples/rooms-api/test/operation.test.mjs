import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createOperation } from '../src/operation.mjs';

const readiness = new Request('http://localhost/ready');
const liveness = new Request('http://localhost/health');
const dispatch = () => Response.json({ status: 'ok' });

async function untilReady(operation) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await operation.fetch(readiness, dispatch)).ok) return;
    await delay(5);
  }
  assert.fail('Worker did not become ready');
}

test('readiness waits for discovery, conceals probe errors and recovers', async () => {
  let available = false;
  const operation = createOperation({
    probe() {
      if (!available) throw new Error('private database URL');
      return true;
    },
    poll: ({ discovered }) => discovered(),
    pollMs: 5,
    closeResources: () => {},
  });
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  operation.start(assert.fail);
  try {
    assert.equal((await operation.fetch(liveness, dispatch)).status, 200);
    assert.equal((await operation.fetch(readiness, dispatch)).status, 503);
    available = true;
    await untilReady(operation);
    available = false;
    const response = await operation.fetch(readiness, dispatch);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'unavailable' });
    available = true;
    await untilReady(operation);
  } finally {
    await operation.shutdown(server);
  }
});

test('worker failure withdraws traffic and bounds an open HTTP stream', { timeout: 2_000 }, async () => {
  const fail = Promise.withResolvers();
  let failure;
  let pending;
  let closed = false;
  const disconnected = Promise.withResolvers();
  const operation = createOperation({
    probe: () => true,
    async poll({ discovered }) {
      discovered();
      await fail.promise;
    },
    closeResources() { closed = true; },
    drainMs: 50,
    shutdownMs: 1_000,
    forceExit: () => assert.fail('HTTP stream should close before hard exit'),
  });
  const server = createServer((_, response) => {
    response.on('close', disconnected.resolve);
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write('data: test\n\n');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  operation.start((error) => {
    failure = error;
    pending = operation.shutdown(server);
  });
  await untilReady(operation);
  const response = await fetch(`http://127.0.0.1:${server.address().port}`);
  const stream = response.body.getReader();
  assert.equal(new TextDecoder().decode((await stream.read()).value), 'data: test\n\n');
  fail.reject(new Error('worker failed'));
  await assert.rejects(stream.read());
  await pending;
  assert.equal(failure.message, 'worker failed');
  await disconnected.promise;
  assert.equal(closed, true);
  assert.equal((await operation.fetch(readiness, dispatch)).status, 503);
  assert.equal((await operation.fetch(new Request('http://localhost/rooms'), dispatch)).status, 503);
});
