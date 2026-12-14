import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { handleRequest } from '../dist/index.js';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function call(name, args, sourceRoot = root) {
  const response = handleRequest({ method: 'tools/call', params: { name, arguments: args } }, sourceRoot);
  assert.equal(response.ok, true, response.error);
  return response.result;
}

test('advertises the package version and reads canonical resources over stdio', async t => {
  const client = new Client({ name: 'test', version: '1' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
    env: { AGENTPLAT_ROOT: root },
  }));
  assert.deepEqual(client.getServerVersion(), { name: 'agentplat-docs', version });
  const { resources } = await client.listResources();
  assert.ok(resources.some(x => x.uri === 'agentplat://spec/agentplat-v1'));
  const resource = await client.readResource({ uri: 'agentplat://spec/agentplat-v1' });
  assert.match(resource.contents[0].text, /Normative concepts/);
});

test('finds relevant executable samples for Planner, Rooms and Mesh', () => {
  for (const [topic, pattern] of [
    ['Planner', /planner.*\.mjs$/], ['Rooms', /^examples\/rooms-api\//], ['Agent Mesh', /^examples\/mesh-multiprocess\//],
  ]) {
    const { sources } = call('find_code_example', { topic });
    assert.match(sources[0], pattern);
    assert.ok(sources.every(source => readFileSync(join(root, source)).length > 0));
  }
  assert.deepEqual(call('find_code_example', { topic: 'no such topic' }).sources, []);
  assert.ok(call('find_code_example', {}).sources.length > 0);
});

test('resolves exact package versions, public entry points and their backing files', () => {
  for (const [name, entry] of [['collective-planning', 'evaluation'], ['rooms', 'mail-channel'], ['mesh', 'coordination']]) {
    const result = call('get_package_api', { package: `@agentplat/${name}` });
    const manifest = JSON.parse(readFileSync(join(root, result.manifest), 'utf8'));
    assert.equal(result.package, manifest.name);
    assert.equal(result.version, manifest.version);
    assert.equal(result.url, `https://www.npmjs.com/package/${manifest.name}/v/${manifest.version}`);
    assert.ok(result.exports.some(item => item.entry === manifest.name));
    const subpath = result.exports.find(item => item.entry === `${manifest.name}/${entry}`);
    assert.deepEqual(subpath.targets.map(item => item.target), Object.values(manifest.exports[`./${entry}`]));
    assert.ok(subpath.targets.every(item => readFileSync(join(root, item.source)).length > 0));
  }
  const missing = { method: 'tools/call', params: { name: 'get_package_api', arguments: { package: '@agentplat/does-not-exist' } } };
  assert.deepEqual(handleRequest(missing, root), { ok: false, error: 'Unknown AgentPlat package: @agentplat/does-not-exist' });
});

test('indexes documents once and ties concept content and excerpts to a revision', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agentplat-docs-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = 'docs/adr/0006-local-inference-control.md';
  const original = '# Local inference control\n\nPolicy for inference assessors.\n';
  const file = join(dir, source);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, original);
  writeFileSync(join(dir, 'docs/architecture.md'), '# Architecture\n\nGeneral inference control references.');
  const results = call('search_agentplat_docs', { query: 'inference control', limit: 1 }, dir);
  const [first] = results;
  assert.equal(first.source, source);
  assert.equal(first.sourceRevision, `sha256:${createHash('sha256').update(original).digest('hex')}`);
  assert.equal(first.excerpt, original.slice(first.excerptStart, first.excerptStart + first.excerpt.length));
  writeFileSync(file, '# Edited after snapshot\n');
  assert.deepEqual(call('search_agentplat_docs', { query: 'inference control', limit: 1 }, dir), results);
  const concept = call('get_concept', { name: 'AgentPlat Inference Control' }, dir);
  assert.equal(concept.source, source);
  assert.equal(concept.content, original);
  assert.equal(concept.revision, first.revision);
  assert.equal(concept.sourceRevision, first.sourceRevision);
  assert.deepEqual(call('search_agentplat_docs', { query: 'no matching phrase' }, dir), []);
  assert.deepEqual(call('search_agentplat_docs', { query: ' ' }, dir), []);
});

test('recommends multiple components with evidence in English and Spanish and can abstain', () => {
  const english = call('map_requirements', { requirements: ['Persistent rooms and distributed agents with task planning'] });
  const spanish = call('map_requirements', { requirements: ['Salas persistentes y agentes distribuidos con planificación de tareas'] });
  assert.equal(english.status, 'matched');
  assert.deepEqual(
    english.recommendations.map(item => item.component),
    ['AgentPlat Agent Mesh', 'AgentPlat Agent Room', 'AgentPlat Planner'],
  );
  assert.deepEqual(english.recommendations.map(item => item.component), spanish.recommendations.map(item => item.component));
  assert.ok(english.recommendations.every(item => item.reasons[0].evidence && item.reasons[0].reason));
  for (const requirements of [[], ['scale it somehow'], ['distributed'], ['without persistent rooms'], ['sin salas persistentes']]) {
    const result = call('map_requirements', { requirements });
    assert.equal(result.status, 'insufficient_information');
    assert.deepEqual(result.recommendations, []);
    assert.deepEqual(result.unmatched, requirements);
  }
  const partial = call('map_requirements', { requirements: ['persistent rooms', 'general performance'] });
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.unmatched, ['general performance']);
});
