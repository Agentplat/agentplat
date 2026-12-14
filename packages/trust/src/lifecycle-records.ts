import type { JsonValue } from "@agentplat/core";
import {
  deepFreeze,
  digestTrustJsonV1,
  TrustValidationError,
} from "./canonical.js";
import {
  digestScopeV1,
  validateEvidenceAttestationV1,
  validateEvidenceChallengeV1,
  validateEvidenceClaimV1,
  validateEvidenceRetractionV1,
} from "./evidence.js";
import { compareUnicode } from "./state-canonical.js";
import type {
  EvidenceContentResolutionInvalidationV1,
  EvidenceContentResolutionV1,
  EvidenceRecordKindV1,
  EvidenceRecordStateV1,
  EvidenceRecordV1,
} from "./types.js";
import {
  assertExactKeys,
  assertIdentifier,
  assertSafeInteger,
  assertToken,
  assertTrustDigest,
  validateReasonCodeV1,
} from "./validation.js";

export function recordKind(record: EvidenceRecordV1): EvidenceRecordKindV1 {
  if ("claimId" in record && "outcome" in record) return "claim";
  if ("attestationId" in record) return "attestation";
  if ("challengeId" in record) return "challenge";
  return "retraction";
}
export function recordId(record: EvidenceRecordV1): string {
  if ("claimId" in record && "outcome" in record) return record.claimId;
  if ("attestationId" in record) return record.attestationId;
  if ("challengeId" in record) return record.challengeId;
  return record.retractionId;
}
/** The record digest is the content-bound suffix of the validated derived ID. */
export function digestEvidenceRecordV1(recordValue: unknown): string {
  const record = validateEvidenceRecordV1(recordValue);
  const id = recordId(record);
  const separator = id.indexOf(":");
  const digest = id.slice(separator + 1);
  assertTrustDigest(digest, "recordDigest");
  return digest;
}
export function validateEvidenceRecordV1(value: unknown): EvidenceRecordV1 {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new TrustValidationError("evidence record is invalid");
  const record = value as Record<string, unknown>;
  if ("outcome" in record) return validateEvidenceClaimV1(record);
  if ("attestationId" in record) return validateEvidenceAttestationV1(record);
  if ("challengeId" in record) return validateEvidenceChallengeV1(record);
  if ("retractionId" in record) return validateEvidenceRetractionV1(record);
  throw new TrustValidationError("evidence record kind is invalid");
}
export function relationDigest(record: EvidenceRecordV1): string {
  if ("claimRelationDigest" in record) return record.claimRelationDigest;
  if ("attestationRelationDigest" in record)
    return record.attestationRelationDigest;
  if ("challengeRelationDigest" in record)
    return record.challengeRelationDigest;
  return record.retractionRelationDigest;
}
export function recordScopeDigest(record: EvidenceRecordV1): string {
  return digestScopeV1(record.scope);
}
export function recordSource(record: EvidenceRecordV1): string {
  return record.sourceId;
}
export function targetOf(
  record: EvidenceRecordV1,
): { kind: "claim" | "attestation"; id: string; digest: string } | null {
  if ("claimId" in record && "outcome" in record) return null;
  if ("attestationId" in record)
    return { kind: "claim", id: record.claimId, digest: record.claimDigest };
  return {
    kind: record.targetKind,
    id: record.targetId,
    digest: record.targetDigest,
  };
}
export function basisReferences(record: EvidenceRecordV1) {
  return "basisReferences" in record ? record.basisReferences : [];
}
export function requireDigest(value: unknown, label: string): string {
  assertTrustDigest(value, label);
  return value as string;
}

export function validateEvidenceRecordStateV1(
  value: unknown,
): EvidenceRecordStateV1 {
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "recordKind",
      "recordId",
      "recordDigest",
      "record",
      "origin",
      "originBindingDigest",
      "originVerifierBindingDigest",
      "originProofDigest",
      "acceptedAtLogicalMs",
      "effectiveAtLogicalMs",
      "status",
    ],
    "record state",
  );
  const input = value as Record<string, unknown>;
  if (input.schemaVersion !== 1)
    throw new TrustValidationError("record state schema is invalid");
  const record = validateEvidenceRecordV1(input.record);
  const kind = recordKind(record),
    id = recordId(record),
    digest = digestEvidenceRecordV1(record);
  if (
    input.recordKind !== kind ||
    input.recordId !== id ||
    input.recordDigest !== digest
  )
    throw new TrustValidationError("record state does not bind record content");
  if (input.origin !== "local" && input.origin !== "verified_mesh")
    throw new TrustValidationError("record origin is invalid");
  requireDigest(input.originBindingDigest, "originBindingDigest");
  if (input.origin === "local") {
    if (
      input.originVerifierBindingDigest !== null ||
      input.originProofDigest !== null
    )
      throw new TrustValidationError("local origin metadata is invalid");
  } else {
    requireDigest(
      input.originVerifierBindingDigest,
      "originVerifierBindingDigest",
    );
    requireDigest(input.originProofDigest, "originProofDigest");
  }
  assertSafeInteger(input.acceptedAtLogicalMs, "acceptedAtLogicalMs");
  assertSafeInteger(input.effectiveAtLogicalMs, "effectiveAtLogicalMs");
  if (
    (input.effectiveAtLogicalMs as number) >
    (input.acceptedAtLogicalMs as number)
  )
    throw new TrustValidationError("record effective time follows acceptance");
  if (
    !(
      [
        "active",
        "pending",
        "retracted",
        "challenged",
        "conflicted",
        "unavailable",
      ] as string[]
    ).includes(input.status as string)
  )
    throw new TrustValidationError("record status is invalid");
  return deepFreeze({ ...input, record } as unknown as EvidenceRecordStateV1);
}

function resolutionBody(
  resolution: EvidenceContentResolutionV1,
): Record<string, unknown> {
  const { resolutionId: _id, resolutionDigest: _digest, ...body } = resolution;
  return body;
}
export function validateEvidenceContentResolutionV1(
  value: unknown,
): EvidenceContentResolutionV1 {
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "resolutionId",
      "resolutionDigest",
      "claimId",
      "claimDigest",
      "scopeDigest",
      "referenceId",
      "referenceDigest",
      "contentDigest",
      "mediaType",
      "encodedBytes",
      "result",
      "resolverBindingDigest",
      "resolvedAtLogicalMs",
    ],
    "content resolution",
  );
  const resolution = value as Record<string, unknown>;
  if (resolution.schemaVersion !== 1)
    throw new TrustValidationError("content resolution schema is invalid");
  assertIdentifier(resolution.claimId, "claimId");
  for (const key of [
    "claimDigest",
    "scopeDigest",
    "contentDigest",
    "resolverBindingDigest",
  ] as const)
    requireDigest(resolution[key], key);
  assertIdentifier(resolution.referenceId, "referenceId");
  assertToken(resolution.mediaType, "mediaType");
  assertSafeInteger(resolution.encodedBytes, "encodedBytes");
  assertSafeInteger(resolution.resolvedAtLogicalMs, "resolvedAtLogicalMs");
  if (
    !(["verified", "unavailable", "mismatched"] as string[]).includes(
      resolution.result as string,
    )
  )
    throw new TrustValidationError("content resolution result is invalid");
  const candidate = resolution as unknown as EvidenceContentResolutionV1;
  const digest = digestTrustJsonV1(
    "content-resolution",
    resolutionBody(candidate) as JsonValue,
  );
  if (
    candidate.resolutionDigest !== digest ||
    candidate.resolutionId !== `content-resolution:${digest}`
  )
    throw new TrustValidationError("content resolution digest is invalid");
  return deepFreeze(structuredClone(candidate));
}
function invalidationBody(
  invalidation: EvidenceContentResolutionInvalidationV1,
): Record<string, unknown> {
  const { invalidationId: _id, ...body } = invalidation;
  return body;
}
export function validateEvidenceContentResolutionInvalidationV1(
  value: unknown,
): EvidenceContentResolutionInvalidationV1 {
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "invalidationId",
      "resolutionId",
      "resolutionDigest",
      "resolverBindingDigest",
      "invalidatedAtLogicalMs",
      "reasonCode",
    ],
    "content invalidation",
  );
  const invalidation = value as Record<string, unknown>;
  if (invalidation.schemaVersion !== 1)
    throw new TrustValidationError("content invalidation schema is invalid");
  assertIdentifier(invalidation.resolutionId, "resolutionId");
  requireDigest(invalidation.resolutionDigest, "resolutionDigest");
  requireDigest(invalidation.resolverBindingDigest, "resolverBindingDigest");
  assertSafeInteger(
    invalidation.invalidatedAtLogicalMs,
    "invalidatedAtLogicalMs",
  );
  validateReasonCodeV1(invalidation.reasonCode);
  const candidate =
    invalidation as unknown as EvidenceContentResolutionInvalidationV1;
  const digest = digestTrustJsonV1(
    "content-resolution-invalidation",
    invalidationBody(candidate) as JsonValue,
  );
  if (candidate.invalidationId !== `content-resolution-invalidation:${digest}`)
    throw new TrustValidationError("content invalidation digest is invalid");
  return deepFreeze(structuredClone(candidate));
}

export function ordered<
  T extends {
    recordDigest?: string;
    resolutionDigest?: string;
    invalidationId?: string;
  },
>(values: readonly T[]): T[] {
  return [...values].sort((a, b) =>
    compareUnicode(
      a.recordDigest ?? a.resolutionDigest ?? a.invalidationId ?? "",
      b.recordDigest ?? b.resolutionDigest ?? b.invalidationId ?? "",
    ),
  );
}
