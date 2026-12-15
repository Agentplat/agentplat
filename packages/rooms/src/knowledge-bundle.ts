import { AgentPlatError } from "@agentplat/core";
import type { ISODateTime, JsonObject, JsonValue } from "@agentplat/core";
import type {
  KnowledgeFragmentCitation,
  RetrievalResult,
} from "@agentplat/memory";

/** One immutable document included in a knowledge bundle revision. */
export interface KnowledgeDocument {
  documentId: string;
  title: string;
  content: string;
  metadata: JsonObject;
}

/** Content-addressed, tenant-scoped knowledge bundle revision. */
export interface KnowledgeBundleRevision {
  tenantId: string;
  bundleId: string;
  version: string;
  reference: string;
  digest: string;
  documents: KnowledgeDocument[];
  createdAt: ISODateTime;
}

/** Immutable revision persistence and reference resolution boundary. */
export interface KnowledgeBundleStore {
  load(
    tenantId: string,
    reference: string,
  ): Promise<KnowledgeBundleRevision | undefined>;
  list(tenantId: string, bundleId: string): Promise<KnowledgeBundleRevision[]>;
  /** Atomically reject duplicate references or versions within a tenant and bundle. */
  insert(bundle: KnowledgeBundleRevision): Promise<boolean>;
}

/** Test-oriented in-memory knowledge bundle store. */
export class InMemoryKnowledgeBundleStore implements KnowledgeBundleStore {
  private readonly bundles = new Map<string, KnowledgeBundleRevision>();
  private readonly versions = new Set<string>();
  async load(tenantId: string, reference: string) {
    const value = this.bundles.get(`${tenantId}\u0000${reference}`);
    return value ? structuredClone(value) : undefined;
  }
  async list(tenantId: string, bundleId: string) {
    return [...this.bundles.values()]
      .filter(
        (bundle) =>
          bundle.tenantId === tenantId && bundle.bundleId === bundleId,
      )
      .map((bundle) => structuredClone(bundle));
  }
  async insert(bundle: KnowledgeBundleRevision) {
    const key = `${bundle.tenantId}\u0000${bundle.reference}`;
    const version = JSON.stringify([
      bundle.tenantId,
      bundle.bundleId,
      bundle.version,
    ]);
    if (this.versions.has(version) || this.bundles.has(key)) return false;
    this.bundles.set(key, structuredClone(bundle));
    this.versions.add(version);
    return true;
  }
}

/** Validates, stores and resolves immutable knowledge bundle revisions. */
export class KnowledgeBundleRegistry {
  private readonly clock: () => Date;
  constructor(
    private readonly store: KnowledgeBundleStore,
    options: { clock?: () => Date } = {},
  ) {
    this.clock = options.clock ?? (() => new Date());
  }

  async createRevision(input: {
    tenantId: string;
    bundleId: string;
    version: string;
    documents: Array<{
      documentId: string;
      title: string;
      content: string;
      metadata?: JsonObject;
    }>;
  }) {
    required(input.tenantId, "tenantId");
    required(input.bundleId, "bundleId");
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(input.version)) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Knowledge bundle version is invalid",
      );
    }
    if (input.documents.length < 1 || input.documents.length > 128) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Knowledge bundle must contain 1 to 128 documents",
      );
    }
    const ids = new Set<string>();
    const documents = input.documents.map((document) => {
      required(document.documentId, "documentId");
      required(document.title, "title");
      if (ids.has(document.documentId)) {
        throw new AgentPlatError(
          "CONFLICT",
          "Knowledge document ID is duplicated",
        );
      }
      ids.add(document.documentId);
      if (new TextEncoder().encode(document.content).byteLength > 256 * 1024) {
        throw new AgentPlatError(
          "VALIDATION_ERROR",
          "Knowledge document exceeds 256 KiB",
        );
      }
      return {
        documentId: document.documentId,
        title: document.title,
        content: document.content,
        metadata: structuredClone(document.metadata ?? {}),
      };
    });
    const draft = {
      tenantId: input.tenantId,
      bundleId: input.bundleId,
      version: input.version,
      documents,
      createdAt: this.clock().toISOString(),
    };
    const digest = await revisionDigest(draft);
    const reference = revisionReference(draft, digest);
    const bundle: KnowledgeBundleRevision = { ...draft, reference, digest };
    const existing = (
      await this.store.list(draft.tenantId, draft.bundleId)
    ).find((candidate) => candidate.version === draft.version);
    if (!existing && (await this.store.insert(bundle)))
      return structuredClone(bundle);
    const replay =
      existing?.reference === reference
        ? existing
        : await this.store.load(draft.tenantId, reference);
    if (replay) return replay;
    throw new AgentPlatError(
      "CONFLICT",
      "Knowledge bundle version is bound to different content",
    );
  }

  async get(tenantId: string, reference: string) {
    const bundle = await this.store.load(tenantId, reference);
    if (!bundle)
      throw new AgentPlatError("NOT_FOUND", "Knowledge bundle not found");
    return bundle;
  }

  async readDocument(tenantId: string, reference: string, documentId: string) {
    const bundle = await this.get(tenantId, reference);
    const document = bundle.documents.find(
      (candidate) => candidate.documentId === documentId,
    );
    if (!document)
      throw new AgentPlatError("NOT_FOUND", "Knowledge document not found");
    return structuredClone(document);
  }

  /** Create a retrieval result with a verifiable span in the selected immutable revision. */
  async readFragment(
    tenantId: string,
    revision: string,
    documentId: string,
    start: number,
    end: number,
  ): Promise<RetrievalResult & { citation: KnowledgeFragmentCitation }> {
    const bundle = structuredClone(await this.get(tenantId, revision));
    const digest = await revisionDigest(bundle);
    if (
      bundle.tenantId !== tenantId ||
      bundle.digest !== digest ||
      bundle.reference !== revision ||
      revisionReference(bundle, digest) !== revision
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Invalid knowledge revision digest or scope",
      );
    }
    const document = bundle.documents.find(
      (candidate) => candidate.documentId === documentId,
    );
    if (!document)
      throw new AgentPlatError("NOT_FOUND", "Knowledge document not found");
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      start >= end ||
      end > document.content.length ||
      splitsSurrogate(document.content, start) ||
      splitsSurrogate(document.content, end)
    ) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Invalid knowledge fragment span",
      );
    }
    const content = document.content.slice(start, end);
    const fragment = { revisionReference: revision, documentId, start, end };
    const fragmentDigest = await digestJson("knowledge-fragment-v1", {
      ...fragment,
      content,
    });
    return {
      sourceId: documentId,
      content,
      citation: {
        ...fragment,
        fragmentDigest,
      },
    };
  }

  /** Resolve a saved citation to its original text. The caller supplies the tenant authority. */
  async resolveFragment(tenantId: string, citation: KnowledgeFragmentCitation) {
    const { revisionReference, documentId, start, end, fragmentDigest } =
      citation;
    const result = await this.readFragment(
      tenantId,
      revisionReference,
      documentId,
      start,
      end,
    );
    if (result.citation.fragmentDigest !== fragmentDigest) {
      throw new AgentPlatError(
        "VALIDATION_ERROR",
        "Invalid knowledge fragment digest",
      );
    }
    return result;
  }
}

function splitsSurrogate(content: string, position: number): boolean {
  return (
    /[\uD800-\uDBFF]/u.test(content.charAt(position - 1)) &&
    /[\uDC00-\uDFFF]/u.test(content.charAt(position))
  );
}

function revisionDigest(
  bundle: Pick<KnowledgeBundleRevision, "bundleId" | "version" | "documents">,
) {
  return digestJson("knowledge-bundle-revision-v1", {
    schemaVersion: 1,
    bundleId: bundle.bundleId,
    version: bundle.version,
    documents: bundle.documents.map(
      ({ documentId, title, content, metadata }) => ({
        documentId,
        title,
        content,
        metadata,
      }),
    ),
  });
}

function revisionReference(
  bundle: Pick<KnowledgeBundleRevision, "bundleId" | "version">,
  digest: string,
) {
  return `knowledge://${bundle.bundleId}@${bundle.version}:${digest}`;
}

async function digestJson(domain: string, value: JsonValue) {
  const bytes = new TextEncoder().encode(`${domain}\u0000${canonical(value)}`);
  const result = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return `sha256:${[...new Uint8Array(result)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
function canonical(value: JsonValue): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical(value[key]!)}`)
    .join(",")}}`;
}
function required(value: string, label: string) {
  if (!value?.trim())
    throw new AgentPlatError("VALIDATION_ERROR", `${label} is required`);
}
