import { createHash } from 'node:crypto';
import type { AuditRecord, AuditSink } from '@agentplat/audit';
import type { McpRuntimePrincipal, RuntimeAction } from './index.js';

export interface IdempotencyStore {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

/** Atomically insert an absent key. All callers must see the winning value. */
export interface AtomicIdempotencyStore extends IdempotencyStore {
  reserve(key: string, value: unknown): Promise<boolean>;
}

export class InMemoryIdempotencyStore implements AtomicIdempotencyStore {
  private readonly values = new Map<string, unknown>();
  async get(key: string) { return this.values.get(key); }
  async set(key: string, value: unknown) { this.values.set(key, value); }
  async reserve(key: string, value: unknown) {
    if (this.values.has(key)) return false;
    this.values.set(key, value);
    return true;
  }
}

/** Identity of a reserved Room mutation, shared by every retry. */
export interface McpMutationOperation {
  readonly id: string;
  readonly tenantId: string;
  readonly actorId: string;
  readonly action: RuntimeAction;
  readonly roomId?: string;
  readonly resourceId: string;
  readonly requestHash: string;
}

/**
 * Host integration for recovering the original result after an uncertain Room
 * write. Concurrent or restarted executions of one operation must commit the
 * Room effect at most once and return the same original result. The adapter
 * must couple the result to the effect or reconcile it from authoritative data.
 */
export interface McpMutationRecovery {
  execute<T>(operation: McpMutationOperation, work: () => Promise<T>): Promise<T>;
}

type Reservation = { operation: McpMutationOperation; audit: AuditRecord };
type Receipt<T> = { value: T };
const queues = new WeakMap<IdempotencyStore, Map<string, Promise<void>>>();

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function fingerprint(value: unknown): string {
  return hash(JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : Number(a > b)));
  }));
}

async function serialize<T>(store: IdempotencyStore, key: string, run: () => Promise<T>) {
  let pending = queues.get(store);
  if (!pending) {
    pending = new Map();
    queues.set(store, pending);
  }
  const result = (pending.get(key) ?? Promise.resolve()).then(run);
  const settled = result.then(() => undefined, () => undefined);
  pending.set(key, settled);
  try {
    return await result;
  } finally {
    if (pending.get(key) === settled) pending.delete(key);
  }
}

export function mutationRunner(options: {
  store: IdempotencyStore;
  recovery?: McpMutationRecovery;
  principal: McpRuntimePrincipal;
  audit: AuditSink;
  now: () => Date;
  auditId: () => string;
}) {
  const { store, recovery, principal, audit, now, auditId } = options;
  const atomic = store as Partial<AtomicIdempotencyStore>;
  if (recovery && !atomic.reserve) throw new Error('MCP mutation recovery requires an atomic idempotency store');

  return async function mutate<T>(
    key: string, action: RuntimeAction, roomId: string | undefined, resourceType: string,
    input: object, work: (resourceId: string) => Promise<T>,
  ): Promise<T> {
    const { tenantId, actorId, actorType = 'machine' } = principal;
    const operationId = hash(JSON.stringify([tenantId, actorId, action, key]));
    const requestHash = fingerprint([roomId ?? null, input]);
    const base = `mcp/v1/${operationId}`;
    return serialize(store, base, async () => {
      let reservation = await store.get(base) as Reservation | undefined;
      let fresh = false;
      if (!reservation) {
        if (await store.get(`${tenantId}:${actorId}:${action}:${key}`) !== undefined) {
          throw new Error('Legacy MCP receipt has no request binding. Reconcile it with the host before retrying.');
        }
        const resourceId = globalThis.crypto.randomUUID();
        const candidate: Reservation = {
          operation: { id: operationId, tenantId, actorId, action, roomId, resourceId, requestHash },
          audit: {
            id: auditId(), tenantId, actorId, actorType, action: `mcp.${action}`,
            resource: { type: resourceType, id: resourceId },
            details: { idempotencyKey: key, ...(roomId === undefined ? {} : { roomId }) },
            createdAt: now().toISOString(),
          },
        };
        if (atomic.reserve) {
          fresh = await atomic.reserve(base, candidate);
          reservation = fresh ? candidate : await store.get(base) as Reservation | undefined;
          if (!reservation) throw new Error('MCP reservation is unavailable');
        } else {
          await store.set(base, candidate);
          fresh = true;
          reservation = candidate;
        }
      }
      if (reservation.operation.requestHash !== requestHash) {
        throw new Error('Idempotency key already bound to a different MCP request');
      }
      const complete = await store.get(`${base}/complete`);
      let applied = await store.get(`${base}/applied`) as Receipt<T> | undefined;
      if (complete === true) {
        if (!applied) throw new Error('MCP mutation receipt is unavailable');
        return applied.value;
      }
      if (!applied) {
        const operation = reservation.operation;
        if (!fresh && !recovery) {
          throw new Error('MCP mutation result is uncertain. Reconcile it with the host before retrying.');
        }
        const apply = () => work(operation.resourceId);
        applied = { value: recovery ? await recovery.execute(operation, apply) : await apply() };
        await store.set(`${base}/applied`, applied);
      }
      await audit.write(reservation.audit);
      await store.set(`${base}/complete`, true);
      return applied.value;
    });
  };
}
