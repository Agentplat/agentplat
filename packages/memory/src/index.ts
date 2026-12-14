import { AgentPlatError } from '@agentplat/core';
import type {
  AgentPlatID,
  ISODateTime,
  JsonObject,
  Metadata,
  TenantScoped,
  Timestamped
} from '@agentplat/core';

export type MessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface Session extends TenantScoped, Timestamped {
  id: AgentPlatID;
  agentId: AgentPlatID;
  userId?: AgentPlatID;
  title?: string;
  metadata?: Metadata;
}

export interface Message extends TenantScoped {
  id: AgentPlatID;
  sessionId: AgentPlatID;
  role: MessageRole;
  content: string;
  name?: string;
  toolCallId?: string;
  toolCalls?: JsonObject[];
  metadata?: Metadata;
  createdAt: ISODateTime;
}

export interface MemoryStore {
  createSession(session: Session): Promise<Session>;
  getSession(
    tenantId: AgentPlatID,
    sessionId: AgentPlatID
  ): Promise<Session | undefined>;
  appendMessage(message: Message): Promise<Message>;
  listMessages(
    tenantId: AgentPlatID,
    sessionId: AgentPlatID
  ): Promise<Message[]>;
}

export interface MessagePageCursor {
  /** UTC timestamp in the same representation used by listMessages. */
  createdAt: ISODateTime;
  sequence: number;
  throughSequence: number;
}

export interface PagedMemoryStore extends MemoryStore {
  listMessagePage(
    tenantId: AgentPlatID,
    sessionId: AgentPlatID,
    options?: { limit?: number; after?: MessagePageCursor }
  ): Promise<{ messages: Message[]; nextCursor?: MessagePageCursor }>;
}

export interface KnowledgeSource extends TenantScoped, Timestamped {
  id: AgentPlatID;
  name: string;
  type: 'file' | 'url' | 'text' | 'external';
  uri?: string;
  metadata?: Metadata;
}

export interface VectorStoreRef {
  provider: string;
  id: string;
  metadata?: Metadata;
}

export interface RetrievalResult {
  sourceId: AgentPlatID;
  content: string;
  score?: number;
  metadata?: Metadata;
  citation?: KnowledgeFragmentCitation;
}

/** Exact text span in an immutable knowledge bundle revision. */
export interface KnowledgeFragmentCitation {
  revisionReference: string;
  documentId: AgentPlatID;
  /** UTF-16 code units, inclusive start and exclusive end. */
  start: number;
  end: number;
  fragmentDigest: string;
}

export interface Retriever {
  search(
    query: string,
    options: { tenantId: AgentPlatID; limit?: number; metadata?: Metadata }
  ): Promise<RetrievalResult[]>;
}

type StoredMessage = {
  message: Message;
  createdAt: ISODateTime;
  sequence: number;
};
type MessageLog = { ordered: StoredMessage[]; byId: Map<string, Message> };

export class InMemoryMemoryStore implements PagedMemoryStore {
  private readonly sessions = new Map<string, Session>();
  private readonly messages = new Map<string, MessageLog>();
  private readonly idempotentMessages: boolean;

  constructor(options: { idempotentMessages?: boolean } = {}) {
    this.idempotentMessages = options.idempotentMessages ?? false;
  }

  async createSession(session: Session): Promise<Session> {
    const key = this.sessionKey(session.tenantId, session.id);
    if (this.sessions.has(key)) {
      throw new AgentPlatError(
        'CONFLICT',
        `Session "${session.id}" already exists`
      );
    }
    const stored = structuredClone(session);
    this.sessions.set(key, stored);
    this.messages.set(key, { ordered: [], byId: new Map() });
    return structuredClone(stored);
  }

  async getSession(
    tenantId: AgentPlatID,
    sessionId: AgentPlatID
  ): Promise<Session | undefined> {
    return structuredClone(
      this.sessions.get(this.sessionKey(tenantId, sessionId))
    );
  }

  async appendMessage(message: Message): Promise<Message> {
    const log = this.messageLog(message.tenantId, message.sessionId);
    const existing = log.byId.get(message.id);
    if (existing) {
      if (messageJson(existing) !== messageJson(message)) {
        throw new AgentPlatError(
          'CONFLICT',
          'Message ID is bound to different content'
        );
      }
      return structuredClone(existing);
    }
    const stored = structuredClone(message);
    const entry = {
      message: stored,
      createdAt: stored.createdAt,
      sequence: log.ordered.length + 1
    };
    log.ordered.splice(afterPosition(log.ordered, entry), 0, entry);
    if (this.idempotentMessages) log.byId.set(stored.id, stored);
    return structuredClone(stored);
  }

  async listMessages(
    tenantId: AgentPlatID,
    sessionId: AgentPlatID
  ): Promise<Message[]> {
    return this.messageLog(tenantId, sessionId).ordered.map(({ message }) =>
      structuredClone(message)
    );
  }

  async listMessagePage(
    tenantId: AgentPlatID,
    sessionId: AgentPlatID,
    { limit = 50, after }: { limit?: number; after?: MessagePageCursor } = {}
  ): Promise<{ messages: Message[]; nextCursor?: MessagePageCursor }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        'Message page limit must be between 1 and 1000'
      );
    }
    const { ordered } = this.messageLog(tenantId, sessionId);
    const throughSequence = after?.throughSequence ?? ordered.length;
    if (
      after &&
      (typeof after.createdAt !== 'string' ||
        !Number.isSafeInteger(after.sequence) ||
        after.sequence < 1 ||
        !Number.isSafeInteger(throughSequence) ||
        throughSequence > ordered.length ||
        after.sequence > throughSequence)
    ) {
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        'Invalid message page cursor'
      );
    }
    const start = after ? afterPosition(ordered, after) : 0;
    if (
      after &&
      (ordered[start - 1]?.sequence !== after.sequence ||
        ordered[start - 1]?.createdAt !== after.createdAt)
    ) {
      throw new AgentPlatError(
        'VALIDATION_ERROR',
        'Invalid message page cursor'
      );
    }
    const messages: Message[] = [];
    let last: StoredMessage | undefined;
    for (let index = start; index < ordered.length; index++) {
      const entry = ordered[index]!;
      if (entry.sequence > throughSequence) continue;
      if (last && messages.length === limit) {
        return {
          messages,
          nextCursor: {
            createdAt: last.createdAt,
            sequence: last.sequence,
            throughSequence
          }
        };
      }
      messages.push(structuredClone(entry.message));
      last = entry;
    }
    return { messages };
  }

  private messageLog(
    tenantId: AgentPlatID,
    sessionId: AgentPlatID
  ): MessageLog {
    const log = this.messages.get(this.sessionKey(tenantId, sessionId));
    if (!log) {
      throw new AgentPlatError(
        'NOT_FOUND',
        `Session "${sessionId}" was not found`
      );
    }
    return log;
  }

  private sessionKey(tenantId: AgentPlatID, sessionId: AgentPlatID): string {
    return JSON.stringify([tenantId, sessionId]);
  }
}

function afterPosition(
  ordered: StoredMessage[],
  key: Pick<StoredMessage, 'createdAt' | 'sequence'>
) {
  let start = 0;
  let end = ordered.length;
  while (start < end) {
    const middle = start + Math.floor((end - start) / 2);
    const entry = ordered[middle]!;
    const comparison =
      entry.createdAt.localeCompare(key.createdAt) ||
      entry.sequence - key.sequence;
    if (comparison <= 0) start = middle + 1;
    else end = middle;
  }
  return start;
}

function messageJson(message: Message): string {
  return JSON.stringify(message, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]])
        )
      : value
  );
}
