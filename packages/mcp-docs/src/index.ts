import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CONCEPTS, conceptDocument, findExamples, packageApi, read, searchDocuments } from './catalog.js';
import { mapRequirements } from './recommendations.js';

export type DocsRequest = { method: string; params?: Record<string, unknown> };
export type DocsResponse = { ok: true; result: unknown } | { ok: false; error: string };

const RESOURCE_FILES: Record<string, string> = {
  'agentplat://docs/architecture': 'docs/architecture.md',
  'agentplat://docs/agent-rooms': 'docs/agent-rooms.md',
  'agentplat://docs/ai-context': 'docs/ai/context.md',
  'agentplat://docs/examples': 'docs/examples.md',
  'agentplat://spec/agentplat-v1': 'docs/specification/agentplat-spec-v1.md',
  'agentplat://spec/agent-mesh': 'docs/specification/agent-mesh-v1.md',
  'agentplat://research/capability-evidence': 'config/collective-capability-baseline-current.json',
};

function repoRoot(explicit?: string): string {
  if (explicit) return explicit;
  if (process.env.AGENTPLAT_ROOT) return process.env.AGENTPLAT_ROOT;
  return existsSync(join(process.cwd(), 'README.md')) ? process.cwd() : join(process.cwd(), '../..');
}
export function handleRequest(request: DocsRequest, root = repoRoot()): DocsResponse {
  try {
    if (request.method === 'resources/list') return { ok: true, result: Object.keys(RESOURCE_FILES).map(uri => ({ uri, name: uri.replace('agentplat://', '') })) };
    if (request.method === 'resources/read') {
      const uri = String(request.params?.uri ?? ''); const file = Object.hasOwn(RESOURCE_FILES, uri) ? RESOURCE_FILES[uri] : undefined;
      if (!file) throw new Error(`Unknown resource: ${uri}`);
      return { ok: true, result: { uri, mimeType: file.endsWith('.json') ? 'application/json' : 'text/markdown', text: read(root, file), source: file } };
    }
    if (request.method === 'tools/list') return { ok: true, result: { tools: ['search_agentplat_docs','get_concept','get_spec','find_code_example','get_package_api','map_requirements','get_validation_status','get_citation'] } };
    if (request.method !== 'tools/call') throw new Error(`Unsupported method: ${request.method}`);
    const name = String(request.params?.name ?? ''); const args = (request.params?.arguments ?? {}) as Record<string, unknown>;
    if (name === 'get_concept') {
      const concept = String(args.name ?? '').trim().toLowerCase();
      const source = CONCEPTS.get(concept) ?? CONCEPTS.get(concept.replace(/^agentplat /, ''));
      if (!source) throw new Error(`Unknown concept: ${concept}`);
      return { ok: true, result: { concept, ...conceptDocument(root, source) } };
    }
    if (name === 'get_spec') return { ok: true, result: { source: 'docs/specification/agentplat-spec-v1.md', content: read(root, 'docs/specification/agentplat-spec-v1.md') } };
    if (name === 'get_citation') return { ok: true, result: { source: 'CITATION.cff', content: read(root, 'CITATION.cff') } };
    if (name === 'get_validation_status') return { ok: true, result: { source: 'config/collective-capability-baseline-current.json', content: read(root, 'config/collective-capability-baseline-current.json'), note: 'Implementation is not equivalent to production-scale empirical validation.' } };
    if (name === 'search_agentplat_docs') {
      const limit = Number(args.limit ?? 10);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('Search limit must be an integer between 1 and 50');
      return { ok: true, result: searchDocuments(root, String(args.query ?? ''), limit) };
    }
    if (name === 'find_code_example') {
      const query = String(args.topic ?? '');
      return { ok: true, result: { query, sources: findExamples(root, query) } };
    }
    if (name === 'get_package_api') return { ok: true, result: packageApi(root, String(args.package ?? '').trim()) };
    if (name === 'map_requirements') {
      const requirements = Array.isArray(args.requirements) ? args.requirements.map(String) : [];
      return { ok: true, result: mapRequirements(requirements) };
    }
    throw new Error(`Unknown tool: ${name}`);
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : String(error) }; }
}
