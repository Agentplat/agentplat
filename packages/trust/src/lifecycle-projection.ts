import { TrustValidationError } from "./canonical.js";
import {
  basisReferences,
  ordered,
  recordScopeDigest,
  recordSource,
  relationDigest,
  targetOf,
} from "./lifecycle-records.js";
import { compareUnicode } from "./state-canonical.js";
import type {
  EvidenceContentProjectionStatusV1,
  EvidenceContentResolutionInvalidationV1,
  EvidenceContentResolutionV1,
  EvidenceRecordStateV1,
  EvidenceRecordStatusV1,
  EvidenceTrustDiagnosticV1,
  EvidenceTrustStateV1,
  TrustReasonCodeV1,
} from "./types.js";

const reachedPendingAge = (
  laterLogicalMs: number,
  acceptedAtLogicalMs: number,
  maximumPendingAgeMs: number,
): boolean =>
  laterLogicalMs >= acceptedAtLogicalMs &&
  laterLogicalMs - acceptedAtLogicalMs >= maximumPendingAgeMs;

function diagnostic(
  record: EvidenceRecordStateV1,
  reasonCode: TrustReasonCodeV1,
): EvidenceTrustDiagnosticV1 {
  return {
    schemaVersion: 1,
    recordId: record.recordId,
    recordDigest: record.recordDigest,
    reasonCode,
  };
}
/** Policy-neutral content projection. Fusion decides whether an unavailable result matters. */
export function projectEvidenceContentStatusV1(
  record: EvidenceRecordStateV1,
  resolutions: readonly EvidenceContentResolutionV1[],
  invalidations: readonly EvidenceContentResolutionInvalidationV1[],
  currentBinding: string | null | undefined,
): EvidenceContentProjectionStatusV1 {
  if (record.recordKind !== "claim" || !("content" in record.record))
    return "not_required";
  const content = record.record.content;
  if (!content || content.kind !== "reference") return "not_required";
  const exact = resolutions.filter(
    (resolution) =>
      resolution.claimId === record.recordId &&
      resolution.claimDigest === record.recordDigest &&
      resolution.scopeDigest === recordScopeDigest(record.record) &&
      resolution.referenceId === content.reference.referenceId &&
      resolution.referenceDigest === content.reference.referenceDigest &&
      resolution.contentDigest === content.contentDigest &&
      resolution.mediaType === content.mediaType &&
      resolution.encodedBytes === content.encodedBytes,
  );
  const verified = exact.filter(
    (resolution) => resolution.result === "verified",
  );
  if (
    verified.some(
      (resolution) =>
        currentBinding === resolution.resolverBindingDigest &&
        !invalidations.some(
          (invalidation) =>
            invalidation.resolutionId === resolution.resolutionId &&
            invalidation.resolutionDigest === resolution.resolutionDigest &&
            invalidation.resolverBindingDigest ===
              resolution.resolverBindingDigest,
        ),
    )
  )
    return "verified";
  if (verified.length > 0) return "stale";
  if (exact.some((resolution) => resolution.result === "mismatched"))
    return "mismatched";
  return "unavailable";
}

/** Re-derives all lifecycle status; no clocks, I/O, or mutable global state are read. */
export function projectEvidenceLifecycleV1(input: {
  readonly records: readonly EvidenceRecordStateV1[];
  readonly logicalTimeMs: number;
  readonly limits: EvidenceTrustStateV1["limits"];
  readonly contentResolutions: readonly EvidenceContentResolutionV1[];
  readonly contentInvalidations: readonly EvidenceContentResolutionInvalidationV1[];
  readonly currentContentResolverBindingDigest?: string | null;
}): {
  records: EvidenceRecordStateV1[];
  diagnostics: EvidenceTrustDiagnosticV1[];
} {
  const records = ordered(input.records);
  const recordKey = (recordId: string, recordDigest: string): string =>
    `${recordId}\u0000${recordDigest}`;
  const byId = new Map(
    records.map((record) => [
      recordKey(record.recordId, record.recordDigest),
      record,
    ]),
  );
  const relations = new Map<string, number>();
  for (const record of records) {
    const key = `${record.recordKind}:${relationDigest(record.record)}`;
    relations.set(key, (relations.get(key) ?? 0) + 1);
  }

  type Result = {
    readonly status: EvidenceRecordStatusV1;
    readonly reason: TrustReasonCodeV1;
    readonly resolvedAt: number;
    readonly maximumBasisDepth: number;
  };
  const evaluateAll = (
    retracted: ReadonlySet<string>,
    challenged: ReadonlySet<string>,
  ): ReadonlyMap<string, Result> => {
    const memo = new Map<string, Result>();
    const evaluate = (
      record: EvidenceRecordStateV1,
      remainingBasisDepth: number,
      path: ReadonlySet<string>,
    ): Result => {
      const memoKey = `${record.recordDigest}\u0000${remainingBasisDepth}`;
      const cached = memo.get(memoKey);
      if (cached) return cached;
      const result = derive(record, remainingBasisDepth, path);
      memo.set(memoKey, result);
      return result;
    };
    const derive = (
      record: EvidenceRecordStateV1,
      remainingBasisDepth: number,
      path: ReadonlySet<string>,
    ): Result => {
      const unavailable = (
        reason: TrustReasonCodeV1,
        resolvedAt = record.acceptedAtLogicalMs,
        maximumBasisDepth = 0,
      ): Result => ({
        status: "unavailable",
        reason,
        resolvedAt,
        maximumBasisDepth,
      });
      if (
        (relations.get(
          `${record.recordKind}:${relationDigest(record.record)}`,
        ) ?? 0) > 1
      )
        return {
          status: "conflicted",
          reason: "relationship_conflict",
          resolvedAt: record.acceptedAtLogicalMs,
          maximumBasisDepth: 0,
        };
      let resolvedAt = record.acceptedAtLogicalMs;
      let maximumBasisDepth = 0;
      const pending = (): Result =>
        reachedPendingAge(
          input.logicalTimeMs,
          record.acceptedAtLogicalMs,
          input.limits.maximumPendingAgeMs,
        )
          ? unavailable("evidence_unavailable", resolvedAt, maximumBasisDepth)
          : {
              status: "pending",
              reason: "pending_target",
              resolvedAt,
              maximumBasisDepth,
            };

      const direct = targetOf(record.record);
      if (direct) {
        const target = byId.get(recordKey(direct.id, direct.digest));
        if (!target) return pending();
        if (
          target.recordKind !== direct.kind ||
          recordScopeDigest(target.record) !== recordScopeDigest(record.record)
        )
          return unavailable("scope_mismatch", resolvedAt, maximumBasisDepth);
        if (
          record.recordKind === "retraction" &&
          recordSource(target.record) !== recordSource(record.record)
        )
          return unavailable(
            "claim_subject_authority_invalid",
            resolvedAt,
            maximumBasisDepth,
          );

        // Direct relationship edges establish presence and causal timing. They
        // do not consume evidence-basis depth and Challenge/Retraction records
        // remain inspectable when their exact target is independently
        // ineffective, as required by policy-bound resolution and audit.
        if (path.has(target.recordDigest))
          return unavailable("evidence_cycle", resolvedAt, maximumBasisDepth);
        const targetResult = evaluate(
          target,
          remainingBasisDepth,
          new Set([...path, target.recordDigest]),
        );
        resolvedAt = Math.max(resolvedAt, targetResult.resolvedAt);
        if (targetResult.status === "pending") return pending();
        if (
          record.recordKind === "attestation" &&
          targetResult.status !== "active"
        )
          return unavailable(
            targetResult.reason === "evidence_cycle" ||
              targetResult.reason === "evidence_depth_exceeded" ||
              targetResult.reason === "scope_mismatch"
              ? targetResult.reason
              : "evidence_unavailable",
            resolvedAt,
            maximumBasisDepth,
          );
      }

      for (const reference of basisReferences(record.record)) {
        if (reference.kind !== "evidence") continue;
        const target = byId.get(
          recordKey(reference.referenceId, reference.referenceDigest),
        );
        if (!target) return pending();
        if (
          recordScopeDigest(target.record) !== recordScopeDigest(record.record)
        )
          return unavailable("scope_mismatch", resolvedAt, maximumBasisDepth);
        if (path.has(target.recordDigest))
          return unavailable("evidence_cycle", resolvedAt, maximumBasisDepth);
        if (remainingBasisDepth === 0)
          return unavailable(
            "evidence_depth_exceeded",
            resolvedAt,
            maximumBasisDepth + 1,
          );
        const targetResult = evaluate(
          target,
          remainingBasisDepth - 1,
          new Set([...path, target.recordDigest]),
        );
        resolvedAt = Math.max(resolvedAt, targetResult.resolvedAt);
        maximumBasisDepth = Math.max(
          maximumBasisDepth,
          1 + targetResult.maximumBasisDepth,
        );
        if (targetResult.status === "pending") return pending();
        if (
          targetResult.status !== "active" ||
          retracted.has(target.recordDigest) ||
          challenged.has(target.recordDigest)
        )
          return unavailable(
            record.recordKind === "challenge"
              ? "challenge_basis_unavailable"
              : targetResult.reason === "evidence_cycle" ||
                  targetResult.reason === "evidence_depth_exceeded" ||
                  targetResult.reason === "scope_mismatch"
                ? targetResult.reason
                : "evidence_unavailable",
            resolvedAt,
            maximumBasisDepth,
          );
      }
      if (
        reachedPendingAge(
          resolvedAt,
          record.acceptedAtLogicalMs,
          input.limits.maximumPendingAgeMs,
        )
      )
        return unavailable(
          "evidence_unavailable",
          resolvedAt,
          maximumBasisDepth,
        );
      return {
        status: "active",
        reason: "accepted",
        resolvedAt,
        maximumBasisDepth,
      };
    };
    return new Map(
      records.map((record) => [
        record.recordDigest,
        evaluate(
          record,
          input.limits.maximumRelationshipDepth,
          new Set([record.recordDigest]),
        ),
      ]),
    );
  };

  const base = evaluateAll(new Set(), new Set());
  const retracted = new Set(
    records
      .filter(
        (record) =>
          record.recordKind === "retraction" &&
          base.get(record.recordDigest)?.status === "active" &&
          base.get(targetOf(record.record)?.digest ?? "")?.status === "active",
      )
      .map((record) => targetOf(record.record)?.digest)
      .filter((digest): digest is string => digest !== undefined),
  );
  const afterRetractions = evaluateAll(retracted, new Set());
  const challengeCandidates = new Set(
    records
      .filter(
        (record) =>
          record.recordKind === "challenge" &&
          afterRetractions.get(record.recordDigest)?.status === "active",
      )
      .map((record) => record.recordDigest),
  );
  const candidateRecords = records.filter((record) =>
    challengeCandidates.has(record.recordDigest),
  );
  const targetDigests = [
    ...new Set(
      candidateRecords
        .map((record) => targetOf(record.record)?.digest)
        .filter((digest): digest is string => digest !== undefined),
    ),
  ].sort(compareUnicode);
  const targetIndex = new Map(
    targetDigests.map((recordDigest, index) => [recordDigest, index]),
  );
  const wordCount = Math.ceil(targetDigests.length / 32);
  const sensitiveMemo = new Map<string, Uint32Array>();
  const sensitiveVisiting = new Set<string>();
  const mergeBits = (target: Uint32Array, source: Uint32Array): void => {
    for (let index = 0; index < target.length; index += 1)
      target[index] = (target[index] | source[index]) >>> 0;
  };
  const setBit = (bits: Uint32Array, index: number): void => {
    bits[Math.floor(index / 32)] =
      (bits[Math.floor(index / 32)] | (1 << (index % 32))) >>> 0;
  };
  const hasBit = (bits: Uint32Array, index: number): boolean =>
    (bits[Math.floor(index / 32)] & (1 << (index % 32))) !== 0;
  const challengeSensitiveTargets = (
    record: EvidenceRecordStateV1,
  ): Uint32Array => {
    const cached = sensitiveMemo.get(record.recordDigest);
    if (cached) return cached;
    const bits = new Uint32Array(wordCount);
    if (sensitiveVisiting.has(record.recordDigest)) return bits;
    sensitiveVisiting.add(record.recordDigest);
    if (record.recordKind === "attestation") {
      const direct = targetOf(record.record);
      const target = direct
        ? byId.get(recordKey(direct.id, direct.digest))
        : undefined;
      if (target) mergeBits(bits, challengeSensitiveTargets(target));
    }
    for (const reference of basisReferences(record.record)) {
      if (reference.kind !== "evidence") continue;
      const index = targetIndex.get(reference.referenceDigest);
      if (index !== undefined) setBit(bits, index);
      const target = byId.get(
        recordKey(reference.referenceId, reference.referenceDigest),
      );
      if (target) mergeBits(bits, challengeSensitiveTargets(target));
    }
    sensitiveVisiting.delete(record.recordDigest);
    sensitiveMemo.set(record.recordDigest, bits);
    return bits;
  };
  const sensitiveByChallenge = candidateRecords.map((record) =>
    challengeSensitiveTargets(record),
  );
  const challengeTargetIndexes = candidateRecords.map((record) =>
    targetIndex.get(targetOf(record.record)!.digest)!,
  );
  const groupUnknown = new Uint32Array(targetDigests.length);
  for (const index of challengeTargetIndexes) groupUnknown[index] += 1;
  const groupHasActive = new Uint8Array(targetDigests.length);
  const challengeState = new Uint8Array(candidateRecords.length);
  const unresolvedGroups = new Uint32Array(candidateRecords.length);
  for (let challenge = 0; challenge < candidateRecords.length; challenge += 1)
    for (let group = 0; group < targetDigests.length; group += 1)
      if (hasBit(sensitiveByChallenge[challenge], group))
        unresolvedGroups[challenge] += 1;
  const queue: number[] = [];
  const assignChallenge = (index: number, state: 1 | 2): void => {
    if (challengeState[index] !== 0) return;
    challengeState[index] = state;
    queue.push(index);
  };
  for (let index = 0; index < candidateRecords.length; index += 1)
    if (unresolvedGroups[index] === 0) assignChallenge(index, 1);
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const challenge = queue[cursor];
    const group = challengeTargetIndexes[challenge];
    groupUnknown[group] -= 1;
    if (challengeState[challenge] === 1 && groupHasActive[group] === 0) {
      groupHasActive[group] = 1;
      for (
        let dependent = 0;
        dependent < candidateRecords.length;
        dependent += 1
      )
        if (hasBit(sensitiveByChallenge[dependent], group))
          assignChallenge(dependent, 2);
    } else if (
      challengeState[challenge] === 2 &&
      groupHasActive[group] === 0 &&
      groupUnknown[group] === 0
    ) {
      for (
        let dependent = 0;
        dependent < candidateRecords.length;
        dependent += 1
      ) {
        if (!hasBit(sensitiveByChallenge[dependent], group)) continue;
        unresolvedGroups[dependent] -= 1;
        if (unresolvedGroups[dependent] === 0) assignChallenge(dependent, 1);
      }
    }
  }
  // State 1 is the well-founded lower fixed point. State 0 is an unresolved
  // recursive blocker cycle; state 2 is definitely blocked. Both are
  // unavailable and therefore cannot mark a target.
  const activeChallenges = new Set(
    candidateRecords
      .filter((_record, index) => challengeState[index] === 1)
      .map((record) => record.recordDigest),
  );
  const unresolvedChallengeDependencies = new Set(
    [...challengeCandidates].filter(
      (recordDigest) => !activeChallenges.has(recordDigest),
    ),
  );
  const challenged = new Set(
    records
      .filter((record) => activeChallenges.has(record.recordDigest))
      .map((record) => targetOf(record.record)?.digest)
      .filter((digest): digest is string => digest !== undefined),
  );
  const final = evaluateAll(retracted, challenged);
  if (
    [...activeChallenges].some(
      (recordDigest) => final.get(recordDigest)?.status !== "active",
    )
  )
    throw new TrustValidationError(
      "challenge projection disagrees with lifecycle closure",
    );
  const projected = records.map((record) => {
    const result = final.get(record.recordDigest)!;
    const status = unresolvedChallengeDependencies.has(record.recordDigest)
      ? "unavailable"
      : retracted.has(record.recordDigest)
        ? "retracted"
        : result.status !== "active"
          ? result.status
          : challenged.has(record.recordDigest)
            ? "challenged"
            : "active";
    const reason = unresolvedChallengeDependencies.has(record.recordDigest)
      ? "challenge_basis_unavailable"
      : status === "challenged"
        ? "challenge_unresolved"
        : status === "retracted"
          ? "evidence_unavailable"
          : result.reason;
    return { record: { ...record, status } as EvidenceRecordStateV1, reason };
  });
  return {
    records: projected.map((entry) => entry.record),
    diagnostics: projected.map((entry) =>
      diagnostic(entry.record, entry.reason),
    ),
  };
}
