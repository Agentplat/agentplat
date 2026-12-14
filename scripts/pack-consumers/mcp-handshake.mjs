import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const packageName = process.argv[2];
const entry = import.meta.resolve(packageName);
const manifestUrl = new URL('../package.json', entry);
const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8'));
const names = { '@agentplat/mcp-docs': 'agentplat-docs', '@agentplat/mcp-runtime': 'agentplat-runtime' };
assert.ok(Object.hasOwn(names, packageName));
const require = createRequire(entry);
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const client = new Client({ name: 'agentplat-pack-smoke', version: '1' });

try {
  if (packageName === '@agentplat/mcp-docs') {
    const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
    const executable = new URL(manifest.bin['agentplat-mcp-docs'], manifestUrl);
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(executable)],
    }));
  } else {
    const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
    const { createRuntimeMcpServer, InMemoryIdempotencyStore } = await import(entry);
    const server = createRuntimeMcpServer({
      service: {},
      principal: { tenantId: 'test-tenant', actorId: 'test-actor' },
      authorizer: { async authorize() {} },
      audit: { async write() {} },
      idempotency: new InMemoryIdempotencyStore(),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  }
  assert.deepEqual(client.getServerVersion(), {
    name: names[packageName],
    version: manifest.version,
  });
} finally {
  await client.close();
}
