import type { JsonValue } from "@agentplat/core";

import { digestAutonomyJsonV1, type AutonomyDigestV1 } from "./canonical.js";

export interface StandingPermissionScopeV1 {
  readonly tenantId: string;
  readonly agentId: string;
  readonly ownerId: string;
}

/** Resolved by the host from an authenticated owner session. */
export interface StandingPermissionOwnerV1 {
  readonly tenantId: string;
  readonly actorId: string;
  readonly assurance: "authenticated_owner";
}

export interface StandingPermissionRuleV1 {
  readonly operation: string;
  readonly situation: string;
  readonly recipient: string;
  readonly allowedLabels: readonly string[];
  readonly excludedLabels: readonly string[];
  readonly maxUses: number;
  readonly maxPerCase: number;
  readonly expiresAtMs: number;
}

export interface StandingPermissionRecordV1 {
  readonly id: string;
  readonly rule: StandingPermissionRuleV1;
  readonly sourceDigest: AutonomyDigestV1;
  readonly reviewDigest: AutonomyDigestV1;
  readonly status: "pending" | "confirmed" | "revoked";
  readonly confirmedAtMs: number | null;
  readonly revokedAtMs: number | null;
}

export interface StandingPermissionMatchV1 {
  readonly operation: string;
  readonly situation: string;
  readonly recipient: string;
  readonly labels: readonly string[];
}

export interface StandingPermissionRequestV1 extends StandingPermissionMatchV1 {
  readonly requestId: string;
  readonly caseId: string;
  readonly origin: "agent" | "owner" | "external" | "unknown";
  readonly payloadDigest: AutonomyDigestV1;
}

type PermissionReason =
  | "standing_permission"
  | "missing_permission"
  | "ambiguous_permission"
  | "excluded_by_permission"
  | "permission_limit_reached"
  | "untrusted_origin"
  | "already_claimed"
  | "request_conflict";

export interface StandingPermissionDecisionV1 {
  readonly verdict: "allow" | "require_approval" | "deny";
  readonly reason: PermissionReason;
  readonly permissionId: string | null;
  readonly reviewDigest: AutonomyDigestV1 | null;
}

export interface StandingPermissionAuditV1 extends StandingPermissionDecisionV1 {
  readonly requestId: string;
  readonly requestDigest: AutonomyDigestV1;
  readonly caseDigest: AutonomyDigestV1;
  readonly evaluatedAtMs: number;
}

export interface StandingPermissionStateV1 {
  readonly lastMutationAtMs: number;
  readonly records: readonly StandingPermissionRecordV1[];
  readonly audits: readonly StandingPermissionAuditV1[];
}

/** Serialize the operation and commit its result atomically per scope. */
export interface StandingPermissionStoreV1 {
  transaction<T>(
    scope: StandingPermissionScopeV1,
    operation: (state: StandingPermissionStateV1) => {
      readonly state: StandingPermissionStateV1;
      readonly result: T;
    },
  ): Promise<T>;
}

/** In-process sandbox store. Effects and durable storage belong to the host. */
export class InMemoryStandingPermissionStoreV1 implements StandingPermissionStoreV1 {
  private readonly states = new Map<string, StandingPermissionStateV1>();

  async transaction<T>(
    scope: StandingPermissionScopeV1,
    operation: (state: StandingPermissionStateV1) => {
      readonly state: StandingPermissionStateV1;
      readonly result: T;
    },
  ): Promise<T> {
    const key = digest("permission_scope", scope);
    const current = this.states.get(key) ?? {
      lastMutationAtMs: 0,
      records: [],
      audits: [],
    };
    const { state, result } = operation(structuredClone(current));
    this.states.set(key, structuredClone(state));
    return structuredClone(result);
  }
}

function digest(domain: string, value: object | string): AutonomyDigestV1 {
  return digestAutonomyJsonV1(domain, value as JsonValue);
}

function token(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    value === value.trim() &&
    !/[\u0000-\u001f\u007f*?]/u.test(value)
  );
}

function positive(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function labels(values: readonly string[]): string[] {
  if (
    !Array.isArray(values) ||
    values.length > 64 ||
    !Array.from(values).every(token) ||
    new Set(values).size !== values.length
  )
    throw new TypeError("standing_permission_labels_invalid");
  return [...values].sort();
}

function match(
  left: StandingPermissionMatchV1,
  right: StandingPermissionMatchV1,
): boolean {
  return (
    left.operation === right.operation &&
    left.situation === right.situation &&
    left.recipient === right.recipient &&
    left.labels.join("\0") === right.labels.join("\0")
  );
}

function decision(
  verdict: StandingPermissionDecisionV1["verdict"],
  reason: PermissionReason,
  permission?: StandingPermissionRecordV1 | StandingPermissionAuditV1,
): StandingPermissionDecisionV1 {
  return {
    verdict,
    reason,
    permissionId:
      (permission &&
        ("id" in permission ? permission.id : permission.permissionId)) ??
      null,
    reviewDigest: permission?.reviewDigest ?? null,
  };
}

function evaluate(
  state: StandingPermissionStateV1,
  request: StandingPermissionRequestV1,
  now: number,
  requestDigest: AutonomyDigestV1,
  caseDigest: AutonomyDigestV1,
): StandingPermissionDecisionV1 {
  if (request.origin === "external" || request.origin === "unknown")
    return decision("deny", "untrusted_origin");
  const claimed = state.audits.find(
    (audit) =>
      audit.requestId === request.requestId && audit.verdict === "allow",
  );
  if (claimed)
    return claimed.requestDigest === requestDigest
      ? decision("deny", "already_claimed", claimed)
      : decision("deny", "request_conflict");

  const candidates = state.records.filter(
    ({ rule, status }) =>
      status === "confirmed" &&
      now < rule.expiresAtMs &&
      rule.operation === request.operation &&
      rule.situation === request.situation &&
      rule.recipient === request.recipient,
  );
  const exception = candidates.find(({ rule }) =>
    request.labels.some((label) => rule.excludedLabels.includes(label)),
  );
  if (exception)
    return decision("require_approval", "excluded_by_permission", exception);
  const applicable = candidates.filter(({ rule }) =>
    request.labels.every((label) => rule.allowedLabels.includes(label)),
  );
  if (applicable.length === 0)
    return decision("require_approval", "missing_permission");
  if (applicable.length > 1)
    return decision("require_approval", "ambiguous_permission");
  const permission = applicable[0]!;
  const uses = state.audits.filter(
    (audit) =>
      audit.verdict === "allow" && audit.permissionId === permission.id,
  );
  if (
    uses.length >= permission.rule.maxUses ||
    uses.filter((audit) => audit.caseDigest === caseDigest).length >=
      permission.rule.maxPerCase
  )
    return decision("require_approval", "permission_limit_reached", permission);
  return decision("allow", "standing_permission", permission);
}

/** Standing authority for exact matches. One-off approvals and effect dispatch use the existing gateway. */
export class StandingPermissionServiceV1 {
  private readonly scope: StandingPermissionScopeV1;

  constructor(
    private readonly store: StandingPermissionStoreV1,
    scope: StandingPermissionScopeV1,
    private readonly clock: () => number,
  ) {
    if (![scope.tenantId, scope.agentId, scope.ownerId].every(token))
      throw new TypeError("standing_permission_scope_invalid");
    this.scope = {
      tenantId: scope.tenantId,
      agentId: scope.agentId,
      ownerId: scope.ownerId,
    };
  }

  async requestReview(
    id: string,
    source: string,
    rule: StandingPermissionRuleV1,
  ) {
    if (
      !token(id) ||
      typeof source !== "string" ||
      !source.trim() ||
      source.length > 8_192 ||
      ![rule.operation, rule.situation, rule.recipient].every(token) ||
      ![rule.maxUses, rule.maxPerCase, rule.expiresAtMs].every(positive) ||
      rule.maxPerCase > rule.maxUses
    )
      throw new TypeError("standing_permission_review_invalid");
    const candidate = {
      operation: rule.operation,
      situation: rule.situation,
      recipient: rule.recipient,
      allowedLabels: labels(rule.allowedLabels),
      excludedLabels: labels(rule.excludedLabels),
      maxUses: rule.maxUses,
      maxPerCase: rule.maxPerCase,
      expiresAtMs: rule.expiresAtMs,
    };
    if (
      candidate.allowedLabels.some((value) =>
        candidate.excludedLabels.includes(value),
      )
    )
      throw new TypeError("standing_permission_conflicting_labels");
    const sourceDigest = digest("permission_source", source);
    const reviewDigest = digest("permission_review", {
      scope: this.scope,
      id,
      sourceDigest,
      rule: candidate,
    });
    const record: StandingPermissionRecordV1 = {
      id,
      sourceDigest,
      reviewDigest,
      rule: candidate,
      status: "pending",
      confirmedAtMs: null,
      revokedAtMs: null,
    };
    return this.store.transaction(this.scope, (state) => {
      const existing = state.records.find((item) => item.id === id);
      if (existing) {
        if (existing.reviewDigest !== reviewDigest)
          throw new Error("standing_permission_id_conflict");
        return { state, result: existing };
      }
      const now = this.now(state);
      if (candidate.expiresAtMs <= now)
        throw new Error("standing_permission_expired");
      return {
        state: {
          ...state,
          lastMutationAtMs: now,
          records: [...state.records, record],
        },
        result: record,
      };
    });
  }

  confirm(
    owner: StandingPermissionOwnerV1,
    id: string,
    reviewDigest: AutonomyDigestV1,
  ) {
    return this.change(owner, id, (record, now) => {
      if (record.reviewDigest !== reviewDigest)
        throw new Error("standing_permission_review_mismatch");
      if (record.status === "revoked")
        throw new Error("standing_permission_revoked");
      if (now >= record.rule.expiresAtMs)
        throw new Error("standing_permission_expired");
      return record.status === "confirmed"
        ? record
        : { ...record, status: "confirmed", confirmedAtMs: now };
    });
  }

  revoke(owner: StandingPermissionOwnerV1, id: string) {
    return this.change(owner, id, (record, now) =>
      record.status === "revoked"
        ? record
        : { ...record, status: "revoked", revokedAtMs: now },
    );
  }

  /** Preview only. Call claim at the sink with the current payload and trusted facts. */
  inspect(
    request: StandingPermissionRequestV1,
  ): Promise<StandingPermissionDecisionV1> {
    return this.check(request, false);
  }

  /** Atomically consumes one use and writes its audit. A replay cannot dispatch again. */
  claim(
    request: StandingPermissionRequestV1,
  ): Promise<StandingPermissionAuditV1> {
    return this.check(request, true);
  }

  async audit(
    owner: StandingPermissionOwnerV1,
  ): Promise<readonly StandingPermissionAuditV1[]> {
    this.assertOwner(owner);
    return this.store.transaction(this.scope, (state) => ({
      state,
      result: state.audits,
    }));
  }

  async records(
    owner: StandingPermissionOwnerV1,
  ): Promise<readonly StandingPermissionRecordV1[]> {
    this.assertOwner(owner);
    return this.store.transaction(this.scope, (state) => ({
      state,
      result: state.records,
    }));
  }

  private check(
    request: StandingPermissionRequestV1,
    claim: boolean,
  ): Promise<StandingPermissionAuditV1> {
    if (
      ![
        request.requestId,
        request.caseId,
        request.operation,
        request.situation,
        request.recipient,
      ].every(token) ||
      !["agent", "owner", "external", "unknown"].includes(request.origin) ||
      !/^sha256:[a-f0-9]{64}$/u.test(request.payloadDigest)
    )
      throw new TypeError("standing_permission_request_invalid");
    const candidate = {
      requestId: request.requestId,
      caseId: request.caseId,
      operation: request.operation,
      situation: request.situation,
      recipient: request.recipient,
      labels: labels(request.labels),
      origin: request.origin,
      payloadDigest: request.payloadDigest,
    };
    const requestDigest = digest("permission_request", {
      scope: this.scope,
      request: candidate,
    });
    const caseDigest = digest("permission_case", candidate.caseId);
    return this.store.transaction(this.scope, (state) => {
      const now = this.now(state);
      const result: StandingPermissionAuditV1 = {
        requestId: candidate.requestId,
        requestDigest,
        caseDigest,
        evaluatedAtMs: now,
        ...evaluate(state, candidate, now, requestDigest, caseDigest),
      };
      return {
        state: claim
          ? {
              ...state,
              lastMutationAtMs: now,
              audits: [...state.audits, result],
            }
          : state,
        result,
      };
    });
  }

  private async change(
    owner: StandingPermissionOwnerV1,
    id: string,
    update: (
      record: StandingPermissionRecordV1,
      now: number,
    ) => StandingPermissionRecordV1,
  ): Promise<StandingPermissionRecordV1> {
    this.assertOwner(owner);
    return this.store.transaction(this.scope, (state) => {
      const current = state.records.find((item) => item.id === id);
      if (!current) throw new Error("standing_permission_unknown");
      const now = this.now(state);
      const result = update(current, now);
      return {
        state: {
          ...state,
          lastMutationAtMs: now,
          records: state.records.map((item) =>
            item === current ? result : item,
          ),
        },
        result,
      };
    });
  }

  private assertOwner(owner: StandingPermissionOwnerV1): void {
    if (
      owner?.assurance !== "authenticated_owner" ||
      owner.actorId !== this.scope.ownerId ||
      owner.tenantId !== this.scope.tenantId
    )
      throw new Error("standing_permission_owner_required");
  }

  private now(state: StandingPermissionStateV1): number {
    const now = this.clock();
    if (!Number.isSafeInteger(now) || now < state.lastMutationAtMs)
      throw new Error("standing_permission_clock_invalid");
    return now;
  }
}

export interface StandingPermissionObservationV1 extends StandingPermissionMatchV1 {
  readonly approvalId: string;
  readonly caseId: string;
}

/** Trusted observations of distinct owner-approved actions. This function creates no authority. */
export function repeatedStandingPermissionObservationsV1(
  observations: readonly StandingPermissionObservationV1[],
  target: StandingPermissionMatchV1,
  minimum = 2,
): readonly string[] {
  if (!Number.isSafeInteger(minimum) || minimum < 2)
    throw new TypeError("standing_permission_minimum_invalid");
  const normalized = { ...target, labels: labels(target.labels) };
  const cases = new Set<string>();
  const approvals = new Set<string>();
  for (const observation of observations) {
    if (
      !token(observation.approvalId) ||
      !token(observation.caseId) ||
      !match(
        { ...observation, labels: labels(observation.labels) },
        normalized,
      ) ||
      cases.has(observation.caseId) ||
      approvals.has(observation.approvalId)
    )
      continue;
    cases.add(observation.caseId);
    approvals.add(observation.approvalId);
  }
  return approvals.size >= minimum ? [...approvals] : [];
}
