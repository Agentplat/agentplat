import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const CONCEPTS = new Map(Object.entries({
  'agent room': 'docs/agent-rooms.md',
  'agent rooms': 'docs/agent-rooms.md',
  'agentplat agent room': 'docs/specification/agent-rooms-v1.md',
  'collaboration protocol': 'docs/specification/collaboration-protocol-v1.md',
  'planner': 'docs/planner/README.md',
  'handoff': 'docs/specification/handoff-v1.md',
  'collective runtime': 'docs/collective-runtime/governed-collective-runtime-v1.md',
  'agent morphogenesis': 'docs/adr/0046-agent-morphogenesis.md',
  'agent mesh': 'docs/specification/agent-mesh-v1.md',
  'inference control': 'docs/adr/0006-local-inference-control.md',
  'evidence boundary': 'docs/ai/context.md',
}));

export function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

export function read(root: string, source: string): string {
  const path = join(root, source);
  if (!isFile(path)) throw new Error(`Canonical source not found: ${source}`);
  return readFileSync(path, 'utf8');
}

function walk(root: string, dir: string): string[] {
  const path = join(root, dir);
  if (!existsSync(path)) return [];
  const entries = readdirSync(path, { withFileTypes: true });
  return entries.flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) return [];
    const source = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return walk(root, source);
    return entry.isFile() ? [source] : [];
  }).sort();
}

function digest(text: string): string {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

function indexedDocument(root: string, source: string) {
  const content = read(root, source);
  return {
    source, content, sourceRevision: digest(content),
    title: content.match(/^# +(.+)$/m)?.[1] ?? '',
    sourceTerms: terms(source),
  };
}

type Document = ReturnType<typeof indexedDocument>;
const indexes = new Map<string, {
  documents: Map<string, Document>;
  revision: string;
  postings: Map<string, Document[]>;
}>();

function index(root: string) {
  const key = resolve(root);
  const existing = indexes.get(key);
  if (existing) return existing;
  const sources = [
    ...walk(root, 'docs').filter(source => /\.(md|json)$/.test(source)),
    'config/collective-capability-baseline-current.json',
  ].filter(source => isFile(join(root, source)));
  const documents = new Map(sources.map(source => [source, indexedDocument(root, source)]));
  const revision = digest(JSON.stringify([...documents.values()].map(({ source, sourceRevision }) => [source, sourceRevision])));
  const postings = new Map<string, Document[]>();
  for (const document of documents.values()) {
    for (const term of new Set(terms(document.content))) {
      const matches = postings.get(term);
      if (matches) matches.push(document);
      else postings.set(term, [document]);
    }
  }
  const snapshot = { documents, revision, postings };
  indexes.set(key, snapshot);
  return snapshot;
}

export function conceptDocument(root: string, source: string) {
  const { documents, revision } = index(root);
  const document = documents.get(source);
  if (!document) throw new Error(`Canonical source not found: ${source}`);
  return { source, content: document.content, sourceRevision: document.sourceRevision, revision };
}

function terms(value: string): string[] {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function searchDocuments(root: string, query: string, limit: number) {
  if (!query.trim()) return [];
  const phrase = query.trim();
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // The posting lists and the phrase matcher share the same word boundaries.
  const left = /^[\p{L}\p{N}]/u.test(phrase) ? '(?<![\\p{L}\\p{N}])' : '';
  const right = /[\p{L}\p{N}]$/u.test(phrase) ? '(?![\\p{L}\\p{N}])' : '';
  const matcher = new RegExp(left + escaped + right, 'iu');
  const queryTerms = terms(phrase);
  const { documents, revision, postings } = index(root);
  const candidates = queryTerms.reduce<Document[] | undefined>((smallest, term) => {
    const matches = postings.get(term) ?? [];
    return !smallest || matches.length < smallest.length ? matches : smallest;
  }, undefined);
  const matches = [];
  for (const { source, content, sourceRevision, title, sourceTerms } of candidates ?? documents.values()) {
    const match = matcher.exec(content);
    if (!match) continue;
    const offset = match.index;
    const score = queryTerms.filter(term => sourceTerms.includes(term)).length * 2 + Number(matcher.test(title));
    const start = Math.max(0, offset - 120);
    matches.push({
      source, score, sourceRevision, revision,
      excerptStart: start,
      excerpt: content.slice(start, offset + match[0].length + 500),
    });
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, limit)
    .map(({ score: _score, ...match }) => match);
}

const topicAliases = new Map([
  ['agentplat planner', 'planner'], ['planning', 'planner'],
  ['agent rooms', 'rooms'], ['agent room', 'rooms'], ['room', 'rooms'],
  ['agentplat agent room', 'rooms'], ['agent mesh', 'mesh'], ['agentplat agent mesh', 'mesh'],
]);

const exampleIndexes = new Map<string, string[]>();

export function findExamples(root: string, query: string) {
  const topic = terms(query).join(' ');
  const requested = terms(topicAliases.get(topic) ?? topic);
  if (query.trim() && !requested.length) return [];
  const key = resolve(root);
  let paths = exampleIndexes.get(key);
  if (!paths) {
    paths = walk(root, 'examples').filter(source => /\.(mjs|js|ts|tsx)$|\/README\.md$/.test(source));
    exampleIndexes.set(key, paths);
  }
  const matches = paths.flatMap(source => {
    const pathTerms = terms(source.slice('examples/'.length));
    if (!requested.every(term => pathTerms.includes(term))) return [];
    const filename = source.split('/').at(-1) ?? '';
    const score = requested.filter(term => terms(filename).includes(term)).length;
    return [{ source, score }];
  });
  return matches.sort((a, b) => b.score - a.score).slice(0, 50).map(({ source }) => source);
}

type Manifest = {
  name: string;
  version: string;
  exports?: Record<string, unknown>;
};

function exportTargets(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).flatMap(exportTargets);
}

export function packageApi(root: string, requested: string) {
  const shortName = requested.replace(/^@agentplat\//, '');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(shortName)) throw new Error(`Unknown AgentPlat package: ${requested}`);
  const directory = `packages/${shortName}`;
  const manifestSource = `${directory}/package.json`;
  const name = `@agentplat/${shortName}`;
  if (!isFile(join(root, manifestSource))) throw new Error(`Unknown AgentPlat package: ${requested}`);
  const manifest = JSON.parse(read(root, manifestSource)) as Manifest;
  if (manifest.name !== name) throw new Error(`Unknown AgentPlat package: ${requested}`);
  const exports = Object.entries(manifest.exports ?? {}).flatMap(([entry, definition]) => {
    if (entry !== '.' && !entry.startsWith('./')) return [];
    const targets = [...new Set(exportTargets(definition))].flatMap(target => {
      if (!target.startsWith('./') || target.split('/').includes('..')) return [];
      const built = `${directory}/${target.slice(2)}`;
      if (isFile(join(root, built))) return [{ target, source: built }];
      const source = built.replace(/\/dist\//, '/src/').replace(/(?:\.d\.ts|\.js)$/, '.ts');
      return isFile(join(root, source)) ? [{ target, source }] : [];
    });
    return targets.length ? [{ entry: entry === '.' ? name : name + entry.slice(1), targets }] : [];
  });
  const readme = `${directory}/README.md`;
  return {
    package: name,
    version: manifest.version,
    source: isFile(join(root, readme)) ? readme : manifestSource,
    manifest: manifestSource,
    url: `https://www.npmjs.com/package/${name}/v/${manifest.version}`,
    exports,
  };
}
