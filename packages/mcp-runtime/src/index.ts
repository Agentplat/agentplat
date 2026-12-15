import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AuditSink } from '@agentplat/audit';
import type { JsonObject } from '@agentplat/core';
import type { RoomService } from '@agentplat/rooms';
import { z } from 'zod';
import { mutationRunner, type IdempotencyStore, type McpMutationRecovery } from './mutations.js';

export { InMemoryIdempotencyStore } from './mutations.js';
export type { AtomicIdempotencyStore, IdempotencyStore, McpMutationOperation, McpMutationRecovery } from './mutations.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

export type RuntimeAction =
  | 'rooms.read' | 'rooms.create' | 'agents.list' | 'tasks.create'
  | 'messages.send' | 'artifacts.read' | 'artifacts.submit'
  | 'approvals.request' | 'audit.read';

export interface McpRuntimePrincipal { tenantId: string; actorId: string; actorType?: 'human' | 'machine' | 'system'; }
export interface McpRuntimeAuthorizer { authorize(principal: McpRuntimePrincipal, action: RuntimeAction, roomId?: string): Promise<void>; }
export interface CreateRuntimeMcpServerOptions {
  service: Pick<RoomService, 'listRooms' | 'createRoom' | 'getRoomState' | 'sendMessage' | 'createTask' | 'createArtifact' | 'requestApproval' | 'listEvents'>;
  principal: McpRuntimePrincipal;
  authorizer: McpRuntimeAuthorizer;
  audit: AuditSink;
  idempotency: IdempotencyStore;
  /** Requires an atomic idempotency store and an audit sink that deduplicates record IDs. */
  recovery?: McpMutationRecovery;
  idGenerator?: () => string;
  clock?: () => Date;
}

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });

export function createRuntimeMcpServer(options: CreateRuntimeMcpServerOptions): McpServer {
  const server = new McpServer({ name: 'agentplat-runtime', version });
  const now = options.clock ?? (() => new Date());
  const id = options.idGenerator ?? (() => globalThis.crypto.randomUUID());
  const authorize = (action: RuntimeAction, roomId?: string) => options.authorizer.authorize(options.principal, action, roomId);
  const audit = async (action: RuntimeAction, resourceType: string, resourceId: string, details: JsonObject = {}) => options.audit.write({ id: id(), tenantId: options.principal.tenantId, actorId: options.principal.actorId, actorType: options.principal.actorType ?? 'machine', action: `mcp.${action}`, resource: { type: resourceType, id: resourceId }, details, createdAt: now().toISOString() });
  const runMutation = mutationRunner({
    store: options.idempotency, recovery: options.recovery, principal: options.principal,
    audit: options.audit, now, auditId: id,
  });
  const mutate = async <T>(
    key: string, action: RuntimeAction, roomId: string | undefined, resourceType: string,
    input: object, work: (resourceId: string) => Promise<T>,
  ) => {
    await authorize(action, roomId);
    return runMutation(key, action, roomId, resourceType, input, work);
  };

  server.registerTool('list_rooms', { description: 'List rooms visible to the authenticated tenant.', inputSchema: {} }, async () => { await authorize('rooms.read'); const rooms = await options.service.listRooms(options.principal.tenantId); await audit('rooms.read', 'room', 'collection'); return text(rooms); });
  server.registerTool('get_room', { description: 'Get a room and its scoped state.', inputSchema: { roomId: z.string().min(1) } }, async ({ roomId }) => { await authorize('rooms.read', roomId); const state = await options.service.getRoomState(options.principal.tenantId, roomId); await audit('rooms.read', 'room', roomId); return text(state); });
  server.registerTool('list_agents', { description: 'List participants in an authorized room.', inputSchema: { roomId: z.string().min(1) } }, async ({ roomId }) => { await authorize('agents.list', roomId); const state = await options.service.getRoomState(options.principal.tenantId, roomId); await audit('agents.list', 'room', roomId); return text(state.participants); });
  server.registerTool('create_room', {
    description: 'Create a room after explicit confirmation.',
    inputSchema: { title: z.string().min(1), goal: z.string().min(1), idempotencyKey: z.string().min(1), confirm: z.literal(true) },
  }, async ({ idempotencyKey, confirm: _confirm, ...input }) => text(await mutate(
    idempotencyKey, 'rooms.create', undefined, 'room', input,
    id => options.service.createRoom(options.principal.tenantId, { ...input, id, createdBy: options.principal.actorId }),
  )));
  server.registerTool('send_message', {
    description: 'Append a scoped room message after explicit confirmation.',
    inputSchema: {
      roomId: z.string().min(1), content: z.string().min(1),
      role: z.enum(['human', 'agent', 'system', 'tool']).default('human'),
      idempotencyKey: z.string().min(1), confirm: z.literal(true),
    },
  }, async ({ roomId, idempotencyKey, confirm: _confirm, ...input }) => text(await mutate(
    idempotencyKey, 'messages.send', roomId, 'message', input,
    id => options.service.sendMessage(options.principal.tenantId, roomId, { ...input, id, authorParticipantId: options.principal.actorId }),
  )));
  server.registerTool('create_task', {
    description: 'Create a room task after explicit confirmation.',
    inputSchema: {
      roomId: z.string().min(1), stepId: z.string().min(1), instruction: z.string().min(1),
      expectedOutput: z.string().min(1), expectedArtifactKind: z.string().min(1),
      idempotencyKey: z.string().min(1), confirm: z.literal(true),
    },
  }, async ({ roomId, idempotencyKey, confirm: _confirm, ...input }) => text(await mutate(
    idempotencyKey, 'tasks.create', roomId, 'task', input,
    id => options.service.createTask(options.principal.tenantId, roomId, { ...input, id }, options.principal.actorId),
  )));
  server.registerTool('get_artifact', { description: 'Get one artifact from an authorized room.', inputSchema: { roomId: z.string().min(1), artifactId: z.string().min(1) } }, async ({ roomId, artifactId }) => { await authorize('artifacts.read', roomId); const state = await options.service.getRoomState(options.principal.tenantId, roomId); const artifact = state.artifacts.find(candidate => candidate.id === artifactId); if (!artifact) return { content: [{ type: 'text' as const, text: `Artifact not found: ${artifactId}` }], isError: true }; await audit('artifacts.read', 'artifact', artifactId); return text(artifact); });
  server.registerTool('submit_artifact', {
    description: 'Create an artifact after explicit confirmation.',
    inputSchema: {
      roomId: z.string().min(1), type: z.string().min(1), title: z.string().min(1),
      content: z.json(), contentType: z.string().optional(),
      idempotencyKey: z.string().min(1), confirm: z.literal(true),
    },
  }, async ({ roomId, idempotencyKey, confirm: _confirm, ...input }) => text(await mutate(
    idempotencyKey, 'artifacts.submit', roomId, 'artifact', input,
    id => options.service.createArtifact(options.principal.tenantId, roomId, { ...input, id, createdBy: options.principal.actorId }),
  )));
  server.registerTool('request_approval', {
    description: 'Request an approval after explicit confirmation.',
    inputSchema: {
      roomId: z.string().min(1), targetType: z.enum(['room', 'task', 'artifact', 'action']),
      targetId: z.string().min(1), action: z.string().optional(),
      idempotencyKey: z.string().min(1), confirm: z.literal(true),
    },
  }, async ({ roomId, idempotencyKey, confirm: _confirm, ...input }) => text(await mutate(
    idempotencyKey, 'approvals.request', roomId, 'approval', input,
    id => options.service.requestApproval(options.principal.tenantId, roomId, { ...input, id, requestedBy: options.principal.actorId }),
  )));
  server.registerTool('get_audit_log', { description: 'Read room lifecycle events visible to the authenticated tenant.', inputSchema: { roomId: z.string().min(1) } }, async ({ roomId }) => { await authorize('audit.read', roomId); const events = await options.service.listEvents(options.principal.tenantId, roomId); await audit('audit.read', 'room', roomId); return text(events); });
  return server;
}
