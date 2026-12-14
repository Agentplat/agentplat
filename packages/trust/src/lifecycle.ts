import type { JsonValue } from "@agentplat/core";
import {
  canonicalTrustJsonBytesV1,
  deepFreeze,
  digestTrustJsonV1,
  TrustValidationError,
} from "./canonical.js";
import {
  normalizeReducerOptions,
  resolveEvidenceCausalAuthorityVerifierV1,
  resolveVerifiedMeshAdmissionVerifierV1,
} from "./admission-verifiers.js";
import { projectEvidenceLifecycleV1 } from "./lifecycle-projection.js";
import {
  basisReferences,
  digestEvidenceRecordV1,
  ordered,
  recordId,
  recordKind,
  recordScopeDigest,
  recordSource,
  requireDigest,
  targetOf,
  validateEvidenceContentResolutionInvalidationV1,
  validateEvidenceContentResolutionV1,
  validateEvidenceRecordV1,
} from "./lifecycle-records.js";
import { validateInputShape } from "./reducer-input.js";
import { compareUnicode, stateCanonicalLimits } from "./state-canonical.js";
import { validateEvidenceTrustStateV1 } from "./state.js";
import { evaluateEvidenceFusionV1 } from "./fusion.js";
import {
  dependencyBindingHeadV1,
  digestEvidenceFusionPolicyV1,
  validateEvidenceFusionPolicyV1,
  validateEvidenceTrustDependencyBindingV1,
} from "./policy.js";
import { createEvidenceCausalAuthorizationV1 } from "./causal.js";
import {
  createTrustProfileV1,
  digestTrustProfileKeyV1,
  trustProfileHeadV1,
} from "./profile.js";
import {
  createActiveQuarantineRecordV1,
  createRecoveredQuarantineRecordV1,
  createReviewRequiredQuarantineRecordV1,
  deriveQuarantineActivationsV1,
  digestTrustQuarantineKeyV1,
  evaluateQuarantineRecoveryV1,
  quarantineHeadV1,
} from "./quarantine.js";
import type {
  EvidenceCausalAuthorizationV1,
  EvidenceRecordStateV1,
  EvidenceTrustEffectV1,
  EvidenceTrustInputV1,
  EvidenceTrustReducerOptionsV1,
  EvidenceTrustReducerResultV1,
  EvidenceTrustStateV1,
  QuarantineRecordV1,
  TrustReasonCodeV1,
} from "./types.js";
import { assertExactKeys } from "./validation.js";

export {
  resolveEvidenceCausalAuthorityVerifierV1,
  resolveVerifiedMeshAdmissionVerifierV1,
} from "./admission-verifiers.js";
export {
  projectEvidenceContentStatusV1,
  projectEvidenceLifecycleV1,
} from "./lifecycle-projection.js";
export {
  digestEvidenceRecordV1,
  validateEvidenceContentResolutionInvalidationV1,
  validateEvidenceContentResolutionV1,
  validateEvidenceRecordV1,
  validateEvidenceRecordStateV1,
} from "./lifecycle-records.js";

function findExact(
  records: readonly EvidenceRecordStateV1[],
  id: string,
  digest: string,
): EvidenceRecordStateV1 | undefined {
  return records.find(
    (item) => item.recordId === id && item.recordDigest === digest,
  );
}
function targetStatus(
  record: EvidenceRecordStateV1,
  records: readonly EvidenceRecordStateV1[],
): TrustReasonCodeV1 | null {
  const target = targetOf(record.record);
  if (!target) return null;
  const found = findExact(records, target.id, target.digest);
  if (!found) return "relationship_target_missing";
  if (
    found.recordKind !== target.kind ||
    recordScopeDigest(found.record) !== recordScopeDigest(record.record)
  )
    return "scope_mismatch";
  if (
    record.recordKind === "retraction" &&
    recordSource(found.record) !== recordSource(record.record)
  )
    return "claim_subject_authority_invalid";
  return null;
}
function effect(
  kind: EvidenceTrustEffectV1["kind"],
  record: EvidenceRecordStateV1 | null,
  reasonCode: TrustReasonCodeV1,
): EvidenceTrustEffectV1 {
  return {
    schemaVersion: 1,
    kind,
    recordId: record?.recordId ?? null,
    recordDigest: record?.recordDigest ?? null,
    reasonCode,
  };
}
function quarantineEffect(
  kind: EvidenceTrustEffectV1["kind"],
  record: QuarantineRecordV1,
  reasonCode: TrustReasonCodeV1,
): EvidenceTrustEffectV1 {
  return {
    schemaVersion: 1,
    kind,
    recordId: record.quarantineId,
    recordDigest: record.quarantineId.slice("quarantine-record:".length),
    reasonCode,
  };
}
function stateEncodedBytes(
  state: Omit<EvidenceTrustStateV1, "encodedBytes">,
): number {
  return canonicalTrustJsonBytesV1(
    { ...state, encodedBytes: 0 } as unknown as JsonValue,
    stateCanonicalLimits(state.limits.maximumStateCanonicalBytes),
  ).byteLength;
}
export function reduceEvidenceTrustStateV1(
  stateValue: EvidenceTrustStateV1,
  inputValue: EvidenceTrustInputV1,
  options: EvidenceTrustReducerOptionsV1 = {},
): EvidenceTrustReducerResultV1 {
  const state = validateEvidenceTrustStateV1(stateValue),
    input = validateInputShape(inputValue),
    normalizedOptions = normalizeReducerOptions(options);
  if (state.causalAuthorizations.length > 0) {
    const registry = normalizedOptions.causalAuthorityVerifierRegistry;
    if (!registry)
      throw new TrustValidationError(
        "retained causal authority requires verifier registry",
      );
    for (const authorization of state.causalAuthorizations) {
      const binding = state.dependencyBindings.find(
        (item) => item.bindingDigest === authorization.authorityBindingDigest,
      );
      const verifier = resolveEvidenceCausalAuthorityVerifierV1(
        registry,
        authorization.authorityBindingDigest,
      );
      if (
        !binding ||
        !verifier ||
        binding.bindingKind !== "causal_authority" ||
        binding.policyDigest !== authorization.policyDigest ||
        verifier.authorityBindingDigest !==
          authorization.authorityBindingDigest ||
        verifier.policyDigest !== authorization.policyDigest ||
        verifier.upstreamBindingDigest !== binding.upstreamBindingDigest ||
        !verifier.verify(authorization)
      )
        throw new TrustValidationError(
          "retained causal authority verification failed",
        );
    }
  }
  if (input.logicalTimeMs < state.logicalTimeHighWaterMs)
    throw new TrustValidationError("logical time rollback");
  let records = [...state.records],
    resolutions = [...state.contentResolutions],
    invalidations = [...state.contentInvalidations],
    policies = [...state.policies],
    dependencyBindings = [...state.dependencyBindings],
    fusionDecisions = [...state.fusionDecisions],
    causalAuthorizations = [...state.causalAuthorizations],
    profiles = [...state.profiles],
    quarantines = [...state.quarantines],
    recoveryDecisions = [...state.recoveryDecisions];
  const effects: EvidenceTrustEffectV1[] = [];
  const currentQuarantineHeads = () =>
    [
      ...quarantines
        .reduce((heads, quarantine) => {
          const head = quarantineHeadV1(quarantine);
          const previous = heads.get(head.quarantineKey);
          if (!previous || previous.revision < head.revision)
            heads.set(head.quarantineKey, head);
          return heads;
        }, new Map<string, EvidenceTrustStateV1["quarantineHeads"][number]>())
        .values(),
    ].sort((left, right) =>
      compareUnicode(left.quarantineKey, right.quarantineKey),
    );
  const dueReviews = currentQuarantineHeads().filter((head) => {
    if (head.status !== "active") return false;
    const quarantine = quarantines.find(
      (candidate) => candidate.quarantineId === head.quarantineId,
    );
    return (
      quarantine !== undefined &&
      quarantine.reviewAfterLogicalMs <= input.logicalTimeMs
    );
  });
  for (const head of dueReviews) {
    const current = quarantines.find(
      (candidate) => candidate.quarantineId === head.quarantineId,
    )!;
    if (
      quarantines.filter(
        (candidate) => candidate.quarantineKey === current.quarantineKey,
      ).length >= state.limits.maximumQuarantineRevisionsPerHead
    ) {
      if (state.logicalTimeHighWaterMs < current.reviewAfterLogicalMs)
        effects.push(
          quarantineEffect(
            "quarantine_review_required",
            current,
            "quarantine_review_required",
          ),
        );
      continue;
    }
    const review = createReviewRequiredQuarantineRecordV1(
      current,
      input.logicalTimeMs,
    );
    quarantines.push(review);
    effects.push(
      quarantineEffect(
        "quarantine_review_required",
        review,
        "quarantine_review_required",
      ),
    );
  }
  if (input.kind === "fusion_evaluated") {
    const decision = evaluateEvidenceFusionV1(
      state,
      input.request,
      input.logicalTimeMs,
    );
    const existing = fusionDecisions.find(
      (candidate) => candidate.fusionDecisionId === decision.fusionDecisionId,
    );
    if (existing) {
      if (existing.fusionDecisionDigest !== decision.fusionDecisionDigest)
        throw new TrustValidationError(
          "fusion decision ID conflicts with existing content",
        );
      effects.push(effect("fusion_evaluated", null, "duplicate"));
    } else {
      if (fusionDecisions.length >= state.limits.maximumRetainedFusionDecisions)
        throw new TrustValidationError("fusion decision capacity exceeded");
      fusionDecisions.push(decision);
      effects.push(effect("fusion_evaluated", null, "accepted"));
    }
  } else if (input.kind === "profile_evaluated") {
    const decision = fusionDecisions.find(
      (candidate) =>
        candidate.fusionDecisionId === input.fusionDecisionId &&
        candidate.fusionDecisionDigest === input.fusionDecisionDigest,
    );
    if (!decision || decision.evaluatedAtLogicalMs !== input.logicalTimeMs)
      throw new TrustValidationError("profile Fusion decision is unavailable");
    const existing = profiles.find(
      (profile) =>
        profile.fusionDecisionId === decision.fusionDecisionId &&
        profile.fusionDecisionDigest === decision.fusionDecisionDigest,
    );
    if (existing) {
      effects.push(effect("profile_evaluated", null, "duplicate"));
    } else {
      const policy = policies.find(
        (candidate) =>
          candidate.policyId === decision.policyId &&
          candidate.policyVersion === decision.policyVersion &&
          digestEvidenceFusionPolicyV1(candidate) === decision.policyDigest,
      );
      const policyHead = state.policyHeads.find(
        (head) => head.policyId === decision.policyId,
      );
      if (
        !policy ||
        !policyHead ||
        policyHead.policyVersion !== decision.policyVersion ||
        policyHead.policyDigest !== decision.policyDigest
      )
        throw new TrustValidationError("profile policy head is unavailable");
      const profileKey = digestTrustProfileKeyV1({
        tenantId: decision.tenantId,
        scopeDigest: decision.scopeDigest,
        subjectDigest: decision.subjectDigest,
        policyDigest: decision.policyDigest,
      });
      const currentHead = state.profileHeads.find(
        (head) => head.profileKey === profileKey,
      );
      if (
        decision.previousProfileDigest !== (currentHead?.profileDigest ?? null)
      )
        throw new TrustValidationError(
          "profile Fusion decision does not bind the current head",
        );
      const historyLength = profiles.filter(
        (profile) =>
          digestTrustProfileKeyV1({
            tenantId: profile.tenantId,
            scopeDigest: profile.scopeDigest,
            subjectDigest: profile.subjectDigest,
            policyDigest: profile.policyDigest,
          }) === profileKey,
      ).length;
      if (
        !currentHead &&
        state.profileHeads.length >= state.limits.maximumProfileHeads
      )
        throw new TrustValidationError("profile head capacity exceeded");
      if (historyLength >= state.limits.maximumProfileRevisionsPerHead)
        throw new TrustValidationError("profile revision capacity exceeded");
      const createdProfile = createTrustProfileV1({
        fusionDecision: decision,
        policy,
        revision: (currentHead?.revision ?? 0) + 1,
        previousProfileId: currentHead?.profileId ?? null,
        previousProfileDigest: currentHead?.profileDigest ?? null,
        updatedAtLogicalMs: input.logicalTimeMs,
      });
      const activationProjections = deriveQuarantineActivationsV1(
        state,
        createdProfile,
        decision,
        policy,
      );
      for (const initialProjection of activationProjections) {
        const quarantineKey = digestTrustQuarantineKeyV1({
          tenantId: decision.tenantId,
          subjectDigest: decision.subjectDigest,
          scopeDigest: decision.scopeDigest,
          dimensionId: initialProjection.dimensionId,
          policyDigest: decision.policyDigest,
        });
        const head = currentQuarantineHeads().find(
          (candidate) => candidate.quarantineKey === quarantineKey,
        );
        if (head?.status === "active" || head?.status === "review_required")
          continue;
        const previous = head
          ? quarantines.find(
              (candidate) => candidate.quarantineId === head.quarantineId,
            )
          : null;
        const projection =
          previous?.status === "recovered"
            ? deriveQuarantineActivationsV1(
                state,
                createdProfile,
                decision,
                policy,
                previous.recoveredAtLogicalMs,
              ).find(
                (candidate) =>
                  candidate.dimensionId === initialProjection.dimensionId,
              )
            : initialProjection;
        if (!projection) continue;
        const heads = currentQuarantineHeads();
        if (!head && heads.length >= state.limits.maximumQuarantineHeads)
          throw new TrustValidationError("quarantine head capacity exceeded");
        const historyLength = quarantines.filter(
          (candidate) => candidate.quarantineKey === quarantineKey,
        ).length;
        if (historyLength >= state.limits.maximumQuarantineRevisionsPerHead)
          throw new TrustValidationError(
            "quarantine revision capacity exceeded",
          );
        const activeForPolicy = heads.filter((candidate) => {
          const record = quarantines.find(
            (item) => item.quarantineId === candidate.quarantineId,
          );
          return (
            record?.policyDigest === decision.policyDigest &&
            (candidate.status === "active" ||
              candidate.status === "review_required")
          );
        }).length;
        if (activeForPolicy >= policy.quarantinePolicy.maximumActiveRecords)
          throw new TrustValidationError("active quarantine capacity exceeded");
        const active = createActiveQuarantineRecordV1({
          revision: (head?.revision ?? 0) + 1,
          previousRecordId: previous?.quarantineId ?? null,
          tenantId: decision.tenantId,
          subjectDigest: decision.subjectDigest,
          scopeDigest: decision.scopeDigest,
          dimensionId: projection.dimensionId,
          policyDigest: decision.policyDigest,
          fusionDecisionId: decision.fusionDecisionId,
          activationEvidence: projection.activationEvidence,
          activationDependencyGroupIds: projection.activationDependencyGroupIds,
          activatedAtLogicalMs: input.logicalTimeMs,
          reviewIntervalMs: projection.reviewIntervalMs,
        });
        quarantines.push(active);
        effects.push(
          quarantineEffect(
            "quarantine_activated",
            active,
            "quarantine_activated",
          ),
        );
      }
      profiles.push(createdProfile);
      effects.push(effect("profile_evaluated", null, "accepted"));
    }
  } else if (input.kind === "quarantine_reviewed") {
    const target = quarantines.find(
      (candidate) =>
        candidate.quarantineId === input.quarantineId &&
        candidate.quarantineKey === input.quarantineKey,
    );
    const decision = fusionDecisions.find(
      (candidate) =>
        candidate.fusionDecisionId === input.fusionDecisionId &&
        candidate.fusionDecisionDigest === input.fusionDecisionDigest,
    );
    const profile = profiles.find(
      (candidate) =>
        candidate.profileId === input.profileId &&
        candidate.profileDigest === input.profileDigest,
    );
    if (!target || !decision || !profile)
      throw new TrustValidationError(
        "quarantine review inputs are unavailable",
      );
    const existing = recoveryDecisions.find(
      (candidate) =>
        candidate.quarantineId === target.quarantineId &&
        candidate.fusionDecisionId === decision.fusionDecisionId &&
        candidate.evaluatedAtLogicalMs === input.logicalTimeMs,
    );
    if (existing) {
      effects.push(
        quarantineEffect("quarantine_reviewed", target, "duplicate"),
      );
    } else {
      const head = currentQuarantineHeads().find(
        (candidate) => candidate.quarantineKey === target.quarantineKey,
      );
      const historyLength = quarantines.filter(
        (candidate) => candidate.quarantineKey === target.quarantineKey,
      ).length;
      const exhaustedActive =
        target.status === "active" &&
        input.logicalTimeMs >= target.reviewAfterLogicalMs &&
        historyLength >= state.limits.maximumQuarantineRevisionsPerHead;
      if (
        head?.quarantineId !== target.quarantineId ||
        (target.status !== "review_required" && !exhaustedActive) ||
        input.logicalTimeMs < target.reviewAfterLogicalMs
      )
        throw new TrustValidationError(
          "quarantine review does not target the current review head",
        );
      if (
        decision.evaluatedAtLogicalMs !== input.logicalTimeMs ||
        profile.fusionDecisionId !== decision.fusionDecisionId ||
        profile.fusionDecisionDigest !== decision.fusionDecisionDigest ||
        profile.updatedAtLogicalMs !== input.logicalTimeMs ||
        profile.tenantId !== target.tenantId ||
        profile.subjectDigest !== target.subjectDigest ||
        profile.scopeDigest !== target.scopeDigest ||
        profile.policyDigest !== target.policyDigest
      )
        throw new TrustValidationError(
          "quarantine review profile binding is invalid",
        );
      const profileKey = digestTrustProfileKeyV1({
        tenantId: profile.tenantId,
        subjectDigest: profile.subjectDigest,
        scopeDigest: profile.scopeDigest,
        policyDigest: profile.policyDigest,
      });
      const profileHead = state.profileHeads.find(
        (candidate) => candidate.profileKey === profileKey,
      );
      if (
        profileHead?.profileId !== profile.profileId ||
        profileHead.profileDigest !== profile.profileDigest
      )
        throw new TrustValidationError(
          "quarantine review profile is not the current head",
        );
      const policy = policies.find(
        (candidate) =>
          digestEvidenceFusionPolicyV1(candidate) === target.policyDigest,
      );
      const policyHead = state.policyHeads.find(
        (candidate) => candidate.policyId === policy?.policyId,
      );
      if (
        !policy ||
        policyHead?.policyVersion !== policy.policyVersion ||
        policyHead.policyDigest !== target.policyDigest
      )
        throw new TrustValidationError(
          "quarantine review policy head is unavailable",
        );
      if (recoveryDecisions.length >= state.limits.maximumRecoveryDecisions)
        throw new TrustValidationError("recovery decision capacity exceeded");
      const recovery = evaluateQuarantineRecoveryV1(
        state,
        target,
        profile,
        decision,
        policy,
        input.logicalTimeMs,
      );
      recoveryDecisions.push(recovery);
      effects.push(
        quarantineEffect(
          "quarantine_reviewed",
          target,
          recovery.disposition === "unavailable"
            ? "quarantine_recovery_unavailable"
            : recovery.disposition === "insufficient"
              ? "quarantine_recovery_insufficient"
              : "quarantine_recovered",
        ),
      );
      if (recovery.disposition === "recovered") {
        const recovered = createRecoveredQuarantineRecordV1(target, recovery);
        quarantines.push(recovered);
        effects.push(
          quarantineEffect(
            "quarantine_recovered",
            recovered,
            "quarantine_recovered",
          ),
        );
      }
    }
  } else if (input.kind === "policy_registered") {
    const policy = validateEvidenceFusionPolicyV1(input.policy, state.limits);
    const policyDigest = digestEvidenceFusionPolicyV1(policy);
    const existing = policies.find(
      (candidate) =>
        candidate.policyId === policy.policyId &&
        candidate.policyVersion === policy.policyVersion,
    );
    if (existing) {
      if (digestEvidenceFusionPolicyV1(existing) !== policyDigest)
        throw new TrustValidationError(
          "policy version conflicts with existing content",
        );
      effects.push(effect("record_duplicate", null, "duplicate"));
    } else {
      if (policies.length >= state.limits.maximumPolicies)
        throw new TrustValidationError("policy capacity exceeded");
      if ((policy.policyVersion === 1) !== (policy.parentPolicyDigest === null))
        throw new TrustValidationError("policy lineage is invalid");
      if (policy.parentPolicyDigest !== null) {
        const parent = policies.find(
          (candidate) =>
            digestEvidenceFusionPolicyV1(candidate) ===
            policy.parentPolicyDigest,
        );
        if (
          !parent ||
          parent.policyId !== policy.policyId ||
          parent.policyVersion + 1 !== policy.policyVersion
        )
          throw new TrustValidationError("policy lineage is invalid");
      }
      policies.push(policy);
      effects.push(effect("policy_registered", null, "accepted"));
    }
  } else if (input.kind === "dependency_binding_registered") {
    const binding = validateEvidenceTrustDependencyBindingV1(input.binding);
    const existing = dependencyBindings.find(
      (candidate) =>
        candidate.bindingKind === binding.bindingKind &&
        candidate.bindingName === binding.bindingName &&
        candidate.bindingVersion === binding.bindingVersion,
    );
    if (existing) {
      if (existing.bindingDigest !== binding.bindingDigest)
        throw new TrustValidationError(
          "dependency binding version conflicts with existing content",
        );
      effects.push(effect("record_duplicate", null, "duplicate"));
    } else {
      if (
        dependencyBindings.length >=
        state.limits.maximumDependencyBindingVersions
      )
        throw new TrustValidationError("dependency binding capacity exceeded");
      if (binding.registeredAtLogicalMs !== input.logicalTimeMs)
        throw new TrustValidationError(
          "dependency binding registration time is invalid",
        );
      if (
        binding.policyDigest !== null &&
        !policies.some(
          (policy) =>
            digestEvidenceFusionPolicyV1(policy) === binding.policyDigest,
        )
      )
        throw new TrustValidationError(
          "dependency binding policy is unregistered",
        );
      if (
        (binding.bindingVersion === 1) !==
        (binding.parentBindingDigest === null)
      )
        throw new TrustValidationError("dependency binding lineage is invalid");
      if (binding.parentBindingDigest !== null) {
        const parent = dependencyBindings.find(
          (candidate) =>
            candidate.bindingDigest === binding.parentBindingDigest,
        );
        if (
          !parent ||
          parent.bindingKind !== binding.bindingKind ||
          parent.bindingName !== binding.bindingName ||
          parent.bindingVersion + 1 !== binding.bindingVersion
        )
          throw new TrustValidationError(
            "dependency binding lineage is invalid",
          );
      }
      if (
        binding.upstreamBindingDigest !== null &&
        !dependencyBindings.some(
          (candidate) =>
            candidate.bindingDigest === binding.upstreamBindingDigest,
        )
      )
        throw new TrustValidationError(
          "dependency binding upstream is unregistered",
        );
      dependencyBindings.push(binding);
      effects.push(effect("dependency_binding_registered", null, "accepted"));
    }
  } else if (input.kind === "causal_authorization_recorded") {
    const authorization = createEvidenceCausalAuthorizationV1({
      ...(input.authorization as Omit<
        EvidenceCausalAuthorizationV1,
        "authorizationId" | "authorizationDigest" | "authorizedAtLogicalMs"
      >),
      authorizedAtLogicalMs: input.logicalTimeMs,
    });
    const record = findExact(
      records,
      authorization.recordId,
      authorization.recordDigest,
    );
    const binding = dependencyBindings.find(
      (item) => item.bindingDigest === authorization.authorityBindingDigest,
    );
    const visibleHead = binding
      ? dependencyBindings
          .filter(
            (item) =>
              item.bindingKind === binding.bindingKind &&
              item.bindingName === binding.bindingName &&
              item.registeredAtLogicalMs <= input.logicalTimeMs,
          )
          .sort((left, right) => right.bindingVersion - left.bindingVersion)[0]
      : null;
    if (
      !record ||
      record.recordKind !== authorization.recordKind ||
      !binding ||
      binding.bindingKind !== "causal_authority" ||
      binding.policyDigest !== authorization.policyDigest ||
      binding.registeredAtLogicalMs > input.logicalTimeMs ||
      binding.validFromLogicalMs > input.logicalTimeMs ||
      (binding.validUntilLogicalMs !== null &&
        input.logicalTimeMs >= binding.validUntilLogicalMs) ||
      visibleHead?.bindingDigest !== binding.bindingDigest
    )
      throw new TrustValidationError("causal authorization binding is invalid");
    const registry = normalizedOptions.causalAuthorityVerifierRegistry;
    const verifier = registry
      ? resolveEvidenceCausalAuthorityVerifierV1(
          registry,
          authorization.authorityBindingDigest,
        )
      : null;
    if (
      !verifier ||
      verifier.authorityBindingDigest !==
        authorization.authorityBindingDigest ||
      verifier.policyDigest !== authorization.policyDigest ||
      verifier.upstreamBindingDigest !== binding.upstreamBindingDigest ||
      !verifier.verify(authorization)
    )
      throw new TrustValidationError("causal authorization proof is invalid");
    const existing = causalAuthorizations.find(
      (item) => item.authorizationId === authorization.authorizationId,
    );
    if (existing) {
      if (existing.authorizationDigest !== authorization.authorizationDigest)
        throw new TrustValidationError(
          "causal authorization ID conflicts with existing content",
        );
      effects.push(effect("causal_authorization_recorded", null, "duplicate"));
    } else {
      if (
        causalAuthorizations.length >= state.limits.maximumCausalAuthorizations
      )
        throw new TrustValidationError(
          "causal authorization capacity exceeded",
        );
      causalAuthorizations.push(authorization);
      effects.push(effect("causal_authorization_recorded", null, "accepted"));
    }
  } else if (input.kind === "record_admitted") {
    const record = validateEvidenceRecordV1(input.record),
      digest = digestEvidenceRecordV1(record),
      id = recordId(record);
    requireDigest(input.originBindingDigest, "originBindingDigest");
    if (input.origin !== "local" && input.origin !== "verified_mesh")
      throw new TrustValidationError("record origin is invalid");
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
      const registry = normalizedOptions.verifiedMeshAdmissionVerifierRegistry;
      const originVerifierBindingDigest =
        input.originVerifierBindingDigest as string;
      const originProofDigest = input.originProofDigest as string;
      const verifier = registry
        ? resolveVerifiedMeshAdmissionVerifierV1(
            registry,
            originVerifierBindingDigest,
          )
        : null;
      if (
        !verifier ||
        verifier.verifierBindingDigest !== originVerifierBindingDigest ||
        verifier.upstreamBindingDigest !== input.originBindingDigest ||
        !verifier.verify({
          recordId: id,
          recordDigest: digest,
          originBindingDigest: input.originBindingDigest,
          originVerifierBindingDigest,
          originProofDigest,
          effectiveAtLogicalMs: input.effectiveAtLogicalMs,
        })
      )
        throw new TrustValidationError("verified mesh origin proof is invalid");
    }
    if (
      basisReferences(record).length >
      state.limits.maximumBasisReferencesPerRecord
    )
      throw new TrustValidationError("basis reference limit exceeded");
    if (
      recordKind(record) === "claim" &&
      "content" in record &&
      record.content !== null
    ) {
      const contentLimit =
        record.content.kind === "reference"
          ? state.limits.maximumContentReferenceBytes
          : state.limits.maximumInlineSummaryBytes;
      if (record.content.encodedBytes > contentLimit)
        throw new TrustValidationError("evidence content size limit exceeded");
    }
    if (
      canonicalTrustJsonBytesV1(record as unknown as JsonValue).byteLength >
      state.limits.maximumRecordCanonicalBytes
    )
      throw new TrustValidationError("record size limit exceeded");
    const existing = records.find((item) => item.recordId === id);
    if (existing) {
      if (existing.recordDigest !== digest)
        throw new TrustValidationError(
          "record ID conflicts with existing content",
        );
      effects.push(effect("record_duplicate", existing, "duplicate"));
    } else {
      const familyLimit = {
        claim: state.limits.maximumClaims,
        attestation: state.limits.maximumAttestations,
        challenge: state.limits.maximumChallenges,
        retraction: state.limits.maximumRetractions,
      }[recordKind(record)];
      if (
        records.filter((item) => item.recordKind === recordKind(record))
          .length >= familyLimit
      )
        throw new TrustValidationError("record family capacity exceeded");
      if (recordKind(record) === "challenge") {
        const scopeDigest = recordScopeDigest(record);
        const sourceChallenges = records.filter(
          (item) =>
            item.recordKind === "challenge" &&
            recordSource(item.record) === record.sourceId &&
            item.record.sourceKind === record.sourceKind &&
            recordScopeDigest(item.record) === scopeDigest,
        );
        if (
          sourceChallenges.length >=
          state.limits.maximumChallengesPerSourceScope
        )
          throw new TrustValidationError(
            "challenge source scope capacity exceeded",
          );
        if (
          targetStatus({ record } as EvidenceRecordStateV1, records) ===
            "relationship_target_missing" &&
          sourceChallenges.filter((item) => item.status === "pending").length >=
            state.limits.maximumPendingChallengesPerSourceScope
        )
          throw new TrustValidationError(
            "pending challenge source scope capacity exceeded",
          );
      }
      const admitted: EvidenceRecordStateV1 = {
        schemaVersion: 1,
        recordKind: recordKind(record),
        recordId: id,
        recordDigest: digest,
        record,
        origin: input.origin,
        originBindingDigest: input.originBindingDigest,
        originVerifierBindingDigest: input.originVerifierBindingDigest,
        originProofDigest: input.originProofDigest,
        acceptedAtLogicalMs: input.logicalTimeMs,
        effectiveAtLogicalMs: input.effectiveAtLogicalMs,
        status: "active",
      };
      records.push(admitted);
      effects.push(effect("record_accepted", admitted, "accepted"));
    }
  } else if (input.kind === "content_resolution_recorded") {
    const resolution = input.resolution as Record<string, unknown>;
    assertExactKeys(
      resolution,
      [
        "schemaVersion",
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
      ],
      "content resolution input",
    );
    const body = { ...resolution, resolvedAtLogicalMs: input.logicalTimeMs };
    const digest = digestTrustJsonV1("content-resolution", body as JsonValue);
    const accepted = validateEvidenceContentResolutionV1({
      ...body,
      resolutionDigest: digest,
      resolutionId: `content-resolution:${digest}`,
    });
    const claim = findExact(records, accepted.claimId, accepted.claimDigest);
    if (
      !claim ||
      claim.recordKind !== "claim" ||
      recordScopeDigest(claim.record) !== accepted.scopeDigest
    )
      throw new TrustValidationError("content resolution target is invalid");
    const content = "content" in claim.record ? claim.record.content : null;
    if (
      !content ||
      content.kind !== "reference" ||
      content.reference.referenceId !== accepted.referenceId ||
      content.reference.referenceDigest !== accepted.referenceDigest ||
      content.contentDigest !== accepted.contentDigest ||
      content.mediaType !== accepted.mediaType ||
      content.encodedBytes !== accepted.encodedBytes
    )
      throw new TrustValidationError(
        "content resolution does not match claim descriptor",
      );
    if (
      accepted.result === "verified" &&
      normalizedOptions.currentContentResolverBindingDigest !==
        accepted.resolverBindingDigest
    )
      throw new TrustValidationError("content resolver binding is not current");
    if (
      !resolutions.some((item) => item.resolutionId === accepted.resolutionId)
    ) {
      if (resolutions.length >= state.limits.maximumContentResolutions)
        throw new TrustValidationError("content resolution capacity exceeded");
      resolutions.push(accepted);
      effects.push(effect("content_resolution_recorded", null, "accepted"));
    } else effects.push(effect("record_duplicate", null, "duplicate"));
  } else if (input.kind === "content_resolution_invalidated") {
    const invalidation = input.invalidation as Record<string, unknown>;
    assertExactKeys(
      invalidation,
      [
        "schemaVersion",
        "resolutionId",
        "resolutionDigest",
        "resolverBindingDigest",
        "reasonCode",
      ],
      "content invalidation input",
    );
    const body = {
      ...invalidation,
      invalidatedAtLogicalMs: input.logicalTimeMs,
    };
    const digest = digestTrustJsonV1(
      "content-resolution-invalidation",
      body as JsonValue,
    );
    const accepted = validateEvidenceContentResolutionInvalidationV1({
      ...body,
      invalidationId: `content-resolution-invalidation:${digest}`,
    });
    const resolution = resolutions.find(
      (item) =>
        item.resolutionId === accepted.resolutionId &&
        item.resolutionDigest === accepted.resolutionDigest,
    );
    if (
      !resolution ||
      resolution.resolverBindingDigest !== accepted.resolverBindingDigest
    )
      throw new TrustValidationError("content invalidation target is invalid");
    if (
      !invalidations.some(
        (item) => item.invalidationId === accepted.invalidationId,
      )
    ) {
      if (invalidations.length >= state.limits.maximumContentInvalidations)
        throw new TrustValidationError(
          "content invalidation capacity exceeded",
        );
      invalidations.push(accepted);
      effects.push(effect("content_invalidation_recorded", null, "accepted"));
    } else effects.push(effect("record_duplicate", null, "duplicate"));
  } else effects.push(effect("logical_time_advanced", null, "accepted"));
  const derived = projectEvidenceLifecycleV1({
    records,
    logicalTimeMs: input.logicalTimeMs,
    limits: state.limits,
    contentResolutions: resolutions,
    contentInvalidations: invalidations,
    currentContentResolverBindingDigest:
      normalizedOptions.currentContentResolverBindingDigest,
  });
  if (
    derived.records.filter((item) => item.status === "pending").length >
    state.limits.maximumPendingRecords
  )
    throw new TrustValidationError("pending record capacity exceeded");
  const statusReasons = new Map(
    derived.diagnostics.map((item) => [item.recordDigest, item.reasonCode]),
  );
  const finalizedEffects = effects.map((item) =>
    item.kind === "record_accepted" && item.recordDigest !== null
      ? {
          ...item,
          reasonCode: statusReasons.get(item.recordDigest) ?? item.reasonCode,
        }
      : item,
  );
  effects.splice(0, effects.length, ...finalizedEffects);
  for (const item of derived.records) {
    const before = state.records.find(
      (candidate) => candidate.recordDigest === item.recordDigest,
    );
    if (before && before.status !== item.status)
      effects.push(
        effect(
          "record_status_changed",
          item,
          statusReasons.get(item.recordDigest) ?? "evidence_unavailable",
        ),
      );
  }
  const nextBase = {
    ...state,
    logicalTimeHighWaterMs: input.logicalTimeMs,
    policies: policies.sort((a, b) =>
      compareUnicode(
        `${a.policyId}\u0000${String(a.policyVersion).padStart(16, "0")}\u0000${digestEvidenceFusionPolicyV1(a)}`,
        `${b.policyId}\u0000${String(b.policyVersion).padStart(16, "0")}\u0000${digestEvidenceFusionPolicyV1(b)}`,
      ),
    ),
    policyHeads: [
      ...[...policies]
        .reduce((heads, policy) => {
          const prior = heads.get(policy.policyId);
          if (!prior || prior.policyVersion < policy.policyVersion)
            heads.set(policy.policyId, {
              policyId: policy.policyId,
              policyVersion: policy.policyVersion,
              policyDigest: digestEvidenceFusionPolicyV1(policy),
            });
          return heads;
        }, new Map<string, EvidenceTrustStateV1["policyHeads"][number]>())
        .values(),
    ].sort((a, b) => compareUnicode(a.policyId, b.policyId)),
    dependencyBindings: dependencyBindings.sort((a, b) =>
      compareUnicode(
        `${a.bindingKind}\u0000${a.bindingName}\u0000${String(a.bindingVersion).padStart(16, "0")}\u0000${a.bindingDigest}`,
        `${b.bindingKind}\u0000${b.bindingName}\u0000${String(b.bindingVersion).padStart(16, "0")}\u0000${b.bindingDigest}`,
      ),
    ),
    dependencyBindingHeads: [
      ...[...dependencyBindings]
        .reduce((heads, binding) => {
          const key = `${binding.bindingKind}\u0000${binding.bindingName}`;
          const prior = heads.get(key);
          if (!prior || prior.bindingVersion < binding.bindingVersion)
            heads.set(key, dependencyBindingHeadV1(binding));
          return heads;
        }, new Map<string, EvidenceTrustStateV1["dependencyBindingHeads"][number]>())
        .values(),
    ].sort((a, b) =>
      compareUnicode(
        `${a.bindingKind}\u0000${a.bindingName}`,
        `${b.bindingKind}\u0000${b.bindingName}`,
      ),
    ),
    causalAuthorizations: causalAuthorizations.sort((a, b) =>
      compareUnicode(a.authorizationDigest, b.authorizationDigest),
    ),
    fusionDecisions: fusionDecisions.sort((a, b) =>
      compareUnicode(a.fusionDecisionDigest, b.fusionDecisionDigest),
    ),
    profiles: profiles.sort((a, b) => {
      const leftKey = digestTrustProfileKeyV1({
        tenantId: a.tenantId,
        scopeDigest: a.scopeDigest,
        subjectDigest: a.subjectDigest,
        policyDigest: a.policyDigest,
      });
      const rightKey = digestTrustProfileKeyV1({
        tenantId: b.tenantId,
        scopeDigest: b.scopeDigest,
        subjectDigest: b.subjectDigest,
        policyDigest: b.policyDigest,
      });
      return (
        compareUnicode(leftKey, rightKey) ||
        a.revision - b.revision ||
        compareUnicode(a.profileDigest, b.profileDigest)
      );
    }),
    profileHeads: [
      ...profiles
        .reduce((heads, profile) => {
          const head = trustProfileHeadV1(profile);
          const prior = heads.get(head.profileKey);
          if (!prior || prior.revision < head.revision)
            heads.set(head.profileKey, head);
          return heads;
        }, new Map<string, EvidenceTrustStateV1["profileHeads"][number]>())
        .values(),
    ].sort((a, b) => compareUnicode(a.profileKey, b.profileKey)),
    quarantines: quarantines.sort((a, b) =>
      compareUnicode(
        `${a.quarantineKey}\u0000${String(a.revision).padStart(16, "0")}\u0000${a.quarantineId}`,
        `${b.quarantineKey}\u0000${String(b.revision).padStart(16, "0")}\u0000${b.quarantineId}`,
      ),
    ),
    quarantineHeads: currentQuarantineHeads(),
    recoveryDecisions: recoveryDecisions.sort((a, b) =>
      compareUnicode(a.recoveryDecisionDigest, b.recoveryDecisionDigest),
    ),
    records: derived.records,
    contentResolutions: ordered(resolutions),
    contentInvalidations: ordered(invalidations),
    pendingRecords: derived.records
      .filter((item) => item.status === "pending")
      .map((item) => item.recordId)
      .sort(compareUnicode),
    diagnostics: derived.diagnostics.slice(0, state.limits.maximumDiagnostics),
    traceDigest: digestTrustJsonV1("trace", {
      previousTraceDigest: state.traceDigest,
      inputKind: input.kind,
      logicalTimeMs: input.logicalTimeMs,
      effects: effects
        .map((item) => ({
          kind: item.kind,
          recordDigest: item.recordDigest,
          reasonCode: item.reasonCode,
        }))
        .sort((a, b) =>
          compareUnicode(
            `${a.kind}:${a.recordDigest ?? ""}`,
            `${b.kind}:${b.recordDigest ?? ""}`,
          ),
        ),
    } as JsonValue),
  };
  const encodedBytes = stateEncodedBytes(nextBase);
  if (encodedBytes > state.limits.maximumStateCanonicalBytes)
    throw new TrustValidationError("state capacity exceeded");
  const next = validateEvidenceTrustStateV1({ ...nextBase, encodedBytes });
  return deepFreeze({
    state: next,
    effects: [...effects].sort((a, b) =>
      compareUnicode(
        `${a.kind}:${a.recordDigest ?? ""}`,
        `${b.kind}:${b.recordDigest ?? ""}`,
      ),
    ),
  });
}
