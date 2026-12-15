import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { InMemoryRoomRepository, RoomService } from '@agentplat/rooms';
import { createRuntimeMcpServer, InMemoryIdempotencyStore } from '../dist/index.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const request = {
  name: 'create_room',
  arguments: { title: 'Architecture', goal: 'Design', idempotencyKey: 'request-1', confirm: true },
};
const principal = { tenantId: 'tenant-a', actorId: 'operator-1' };

async function connect(t, options) {
  const server = createRuntimeMcpServer({
    principal,
    authorizer: { async authorize() {} },
    ...options,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const close = async () => { await client.close(); await server.close(); };
  t.after(close);
  return { client, close };
}

function change(overrides) {
  return { ...request, arguments: { ...request.arguments, ...overrides } };
}

test('legacy get/set stores serialize mutations and bind request content and Room scope', async t => {
  const receipts = new Map();
  const idempotency = {
    async get(key) { return receipts.get(key); },
    async set(key, value) { receipts.set(key, value); },
  };
  const repository = new InMemoryRoomRepository();
  const service = new RoomService({ repository });
  const events = [];
  let allowed = true;
  const options = {
    service, idempotency,
    authorizer: { async authorize() { if (!allowed) throw new Error('Authorization denied'); } },
    audit: { async write(record) { events.push(record); } },
  };
  const { client } = await connect(t, options);
  const { client: other } = await connect(t, options);
  assert.deepEqual(client.getServerVersion(), { name: 'agentplat-runtime', version });
  assert.ok((await client.listTools()).tools.some(tool => tool.name === 'create_room'));

  const results = await Promise.all([client.callTool(request), other.callTool(request), client.callTool(request)]);
  assert.equal(results[0].isError, undefined);
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(results[2], results[0]);
  const rooms = await service.listRooms(principal.tenantId);
  assert.equal(rooms.length, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].resource.id, rooms[0].id);
  assert.equal((await service.listEvents(principal.tenantId, rooms[0].id)).length, 1);

  const conflict = await other.callTool(change({ goal: 'Different goal' }));
  assert.equal(conflict.isError, true);
  assert.match(conflict.content[0].text, /different MCP request/);
  allowed = false;
  assert.equal((await other.callTool(request)).isError, true);
  allowed = true;

  const room = rooms[0].id;
  const artifact = { name: 'submit_artifact', arguments: {
    roomId: room, title: 'Proposal', type: 'text', content: { x: 1, y: 2 },
    idempotencyKey: 'artifact-key', confirm: true,
  } };
  const submitted = await client.callTool(artifact);
  assert.equal(submitted.isError, undefined);
  assert.deepEqual(await other.callTool({
    ...artifact, arguments: { ...artifact.arguments, content: { y: 2, x: 1 } },
  }), submitted);
  const otherRoom = await service.createRoom(principal.tenantId, { title: 'Other', goal: 'Review' });
  const moved = await other.callTool({ ...artifact, arguments: { ...artifact.arguments, roomId: otherRoom.id } });
  assert.equal(moved.isError, true);
  assert.match(moved.content[0].text, /different MCP request/);
});

test('all scoped Room mutation tools use one resource and one audit record per key', async t => {
  const service = new RoomService({ repository: new InMemoryRoomRepository() });
  const room = await service.createRoom(principal.tenantId, { title: 'Review', goal: 'Decide' });
  await service.addParticipant(principal.tenantId, room.id, {
    id: principal.actorId, type: 'human', displayName: 'Operator', role: 'reviewer',
  });
  const records = [];
  const { client } = await connect(t, {
    service,
    idempotency: new InMemoryIdempotencyStore(),
    audit: { async write(record) { records.push(record); } },
  });
  const mutations = [
    ['send_message', 'message', { content: 'Review the draft' }],
    ['create_task', 'task', {
      stepId: 'draft', instruction: 'Prepare a proposal', expectedOutput: 'Draft', expectedArtifactKind: 'text',
    }],
    ['submit_artifact', 'artifact', { title: 'Proposal', type: 'text', content: 'Synthetic draft' }],
    ['request_approval', 'approval', { targetType: 'room', targetId: room.id }],
  ];
  for (const [name, type, args] of mutations) {
    const operation = { name, arguments: { ...args, roomId: room.id, idempotencyKey: 'same-key', confirm: true } };
    const [first, second] = await Promise.all([client.callTool(operation), client.callTool(operation)]);
    assert.equal(first.isError, undefined, first.content[0].text);
    assert.deepEqual(second, first);
    assert.deepEqual(records.at(-1).resource, { type, id: JSON.parse(first.content[0].text).id });
    assert.equal(records.at(-1).details.roomId, room.id);
  }
  assert.equal(records.length, mutations.length);
  const state = await service.getRoomState(principal.tenantId, room.id);
  assert.deepEqual([state.messages.length, state.tasks.length, state.artifacts.length, state.approvals.length], [1, 1, 1, 1]);
});

function restartFixture(failAt) {
  const journal = new Map();
  const effects = new Map();
  const auditRecords = new Map();
  let mutationCalls = 0;
  let fail = true;
  function interrupt(phase) {
    if (!fail || failAt !== phase) return;
    fail = false;
    throw new Error(`Interrupted ${phase}`);
  }
  function options() {
    // Separate adapter instances simulate reconnecting to the same durable backends.
    return {
      service: { async createRoom(tenantId, input) {
        mutationCalls++;
        return { ...input, tenantId };
      } },
      idempotency: {
        async get(key) { return journal.get(key); },
        async reserve(key, value) {
          interrupt('before reservation');
          if (journal.has(key)) return false;
          journal.set(key, structuredClone(value));
          interrupt('after reservation');
          return true;
        },
        async set(key, value) {
          const stage = key.split('/').at(-1);
          interrupt(`before ${stage}`);
          journal.set(key, structuredClone(value));
          interrupt(`after ${stage}`);
        },
      },
      recovery: {
        async execute(operation, work) {
          if (!effects.has(operation.id)) {
            interrupt('before effect');
            // The synthetic owner combines the effect and original result in this entry.
            const committed = Promise.resolve().then(work);
            effects.set(operation.id, committed);
            await committed;
            interrupt('after effect');
          }
          return effects.get(operation.id);
        },
      },
      audit: {
        async write(record) {
          interrupt('before audit');
          const existing = auditRecords.get(record.id);
          if (existing) assert.deepEqual(existing, record);
          auditRecords.set(record.id, structuredClone(record));
          interrupt('after audit');
        },
      },
    };
  }
  return { options, effects, auditRecords, mutationCalls: () => mutationCalls };
}

for (const phase of [
  'before reservation', 'after reservation', 'before effect', 'after effect',
  'before applied', 'after applied', 'before audit', 'after audit', 'before complete', 'after complete',
]) {
  test(`recovers one logical mutation across restart at ${phase}`, async t => {
    const fixture = restartFixture(phase);
    const first = await connect(t, fixture.options());
    const failure = await first.client.callTool(request);
    assert.equal(failure.isError, true);
    assert.match(failure.content[0].text, new RegExp(`Interrupted ${phase}`));
    await first.close();

    const retry = await connect(t, fixture.options());
    const peer = await connect(t, fixture.options());
    const [result, concurrent] = await Promise.all([retry.client.callTool(request), peer.client.callTool(request)]);
    assert.equal(result.isError, undefined);
    assert.deepEqual(concurrent, result);
    assert.equal(fixture.mutationCalls(), 1);
    assert.equal(fixture.effects.size, 1);
    assert.equal(fixture.auditRecords.size, 1);
    const original = await fixture.effects.values().next().value;
    assert.deepEqual(JSON.parse(result.content[0].text), original);
    assert.equal(fixture.auditRecords.values().next().value.resource.id, original.id);
  });
}

test('atomic reservations reject concurrent conflicting content across store instances', async t => {
  const fixture = restartFixture();
  const first = await connect(t, fixture.options());
  const second = await connect(t, fixture.options());
  const results = await Promise.all([
    first.client.callTool(request),
    second.client.callTool(change({ goal: 'Different goal' })),
  ]);
  assert.equal(results.filter(result => !result.isError).length, 1);
  assert.match(results.find(result => result.isError).content[0].text, /different MCP request/);
  assert.equal(fixture.mutationCalls(), 1);
  assert.equal(fixture.auditRecords.size, 1);
});

test('unbound historical receipts and ambiguous legacy writes require reconciliation', async t => {
  let calls = 0;
  const store = new InMemoryIdempotencyStore();
  await store.set('tenant-a:operator-1:rooms.create:previous', { id: 'old-room' });
  const options = {
    idempotency: store,
    service: { async createRoom() { calls++; throw new Error('Lost Room acknowledgement'); } },
    audit: { async write() { assert.fail('unexpected audit'); } },
  };
  const first = await connect(t, options);
  const historical = await first.client.callTool(change({ idempotencyKey: 'previous' }));
  assert.match(historical.content[0].text, /Legacy MCP receipt/);
  assert.equal(calls, 0);
  await first.client.callTool(request);
  await first.close();
  const second = await connect(t, options);
  const retry = await second.client.callTool(request);
  assert.match(retry.content[0].text, /result is uncertain/);
  assert.equal(calls, 1);
});
