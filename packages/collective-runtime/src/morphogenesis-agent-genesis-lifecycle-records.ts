import {
  digestPlanningJsonV1,
  type PlanningDigestV1,
  type PlanningJson,
} from "@agentplat/collective-planning";
import type { AgentPlatID } from "@agentplat/core";
import {
  validateMorphogenesisAgentGenesisDraftV6,
  validateMorphogenesisAgentGenesisPolicyV6,
  type MorphogenesisAgentGenesisPolicyV6,
} from "./morphogenesis-agent-genesis.js";
import type { MorphogenesisAgentGenesisProbationEligibilityV6 } from "./morphogenesis-agent-genesis-integrations.js";
import type {
  MorphogenesisAgentGenesisActionV6,
  MorphogenesisAgentGenesisEntryV6,
  MorphogenesisAgentGenesisLifecyclePolicyV6,
  MorphogenesisAgentGenesisLifecycleStateV6,
  MorphogenesisAgentGenesisProbationReceiptV6,
  MorphogenesisAgentGenesisRecommendationV6,
  MorphogenesisAgentGenesisReviewV6,
  MorphogenesisAgentGenesisStatusV6,
} from "./morphogenesis-agent-genesis-lifecycle.js";
import {
  createMorphogenesisAgentAttestationV1,
  createMorphogenesisLifecycleAgentV1,
} from "./morphogenesis-execution.js";
import { createMorphogenesisTerminalAgentReceiptV1 } from "./morphogenesis-retirement.js";
import type { MorphogenesisStrategyReviewRouteV3 } from "./morphogenesis-strategy-governance.js";

export function createMorphogenesisAgentGenesisLifecyclePolicyV6(
  input: Omit<MorphogenesisAgentGenesisLifecyclePolicyV6, "policyDigest">,
): MorphogenesisAgentGenesisLifecyclePolicyV6 {
  if (input.schemaVersion !== 6)
    fail("Agent Genesis lifecycle policy version is invalid");
  const body = freeze({
    schemaVersion: 6 as const,
    policyId: id(input.policyId),
    policyVersion: positive(input.policyVersion),
    genesisPolicyDigest: sha(input.genesisPolicyDigest),
    allowedActions: enums(
      input.allowedActions,
      ACTIONS,
      "Agent Genesis actions",
    ),
    allowedReviewRoutes: enums(
      input.allowedReviewRoutes,
      ROUTES,
      "Agent Genesis review routes",
    ),
    requireIndependentReviewer: bool(input.requireIndependentReviewer),
    maximumProbationObservations: positive(input.maximumProbationObservations),
    minimumProbationObservations: positive(input.minimumProbationObservations),
    minimumProbationSuccesses: positive(input.minimumProbationSuccesses),
    maximumUnsafeObservations: nonNegative(input.maximumUnsafeObservations),
    maximumPendingRecommendations: positive(
      input.maximumPendingRecommendations,
    ),
    maximumHistory: positive(input.maximumHistory),
    maximumCommitAttempts: positive(input.maximumCommitAttempts),
  });
  if (
    body.minimumProbationObservations > body.maximumProbationObservations ||
    body.minimumProbationSuccesses > body.minimumProbationObservations
  )
    fail("Agent Genesis probation policy is inconsistent");
  return freeze({
    ...body,
    policyDigest: digest(
      "morphogenesis-agent-genesis-lifecycle-policy-v6",
      body,
    ),
  });
}

export function createMorphogenesisAgentGenesisReviewV6(
  input: Omit<
    MorphogenesisAgentGenesisReviewV6,
    "schemaVersion" | "reviewDigest"
  >,
) {
  const expected =
    input.route === "authorized_agent"
      ? "agent"
      : input.route === "authorized_person"
        ? "person"
        : "collective";
  if (input.actorType !== expected)
    fail("Agent Genesis reviewer type is invalid");
  const body = freeze({
    schemaVersion: 6 as const,
    reviewId: id(input.reviewId),
    recommendationDigest: sha(input.recommendationDigest),
    route: one(input.route, ROUTES, "Agent Genesis review route"),
    actorType: input.actorType,
    actorId: id(input.actorId),
    actorMandateDigest: sha(input.actorMandateDigest),
    independenceGroupId: id(input.independenceGroupId),
    disposition: one(
      input.disposition,
      new Set<"approved" | "rejected">(["approved", "rejected"]),
      "Agent Genesis review disposition",
    ),
    proofDigest: sha(input.proofDigest),
    reviewedAtLogicalMs: nonNegative(input.reviewedAtLogicalMs),
    expiresAtLogicalMs: positive(input.expiresAtLogicalMs),
  });
  if (body.expiresAtLogicalMs <= body.reviewedAtLogicalMs)
    fail("Agent Genesis review window is invalid");
  return freeze({
    ...body,
    reviewDigest: digest("morphogenesis-agent-genesis-review-v6", body),
  });
}

export function validateMorphogenesisAgentGenesisLifecyclePolicyV6(
  value: MorphogenesisAgentGenesisLifecyclePolicyV6,
) {
  return validatePolicy(value);
}
export function validateMorphogenesisAgentGenesisRecommendationV6(
  value: MorphogenesisAgentGenesisRecommendationV6,
) {
  const normalized = recommendationRecord(
    {
      recommendationId: value.recommendationId,
      action: value.action,
      draftDigest: value.draftDigest,
      proposerId: value.proposerId,
      proposerImplementationDigest: value.proposerImplementationDigest,
      reviewRoute: value.reviewRoute,
      evidenceDigests: value.evidenceDigests,
      proposedAtLogicalMs: value.proposedAtLogicalMs,
      expiresAtLogicalMs: value.expiresAtLogicalMs,
    },
    {
      stateDigest: value.stateDigest,
      revision: value.stateRevision,
    } as MorphogenesisAgentGenesisLifecycleStateV6,
  );
  if (
    normalized.recommendationDigest !== value.recommendationDigest ||
    value.advisoryOnly !== true
  )
    fail("Agent Genesis recommendation is invalid");
  return normalized;
}

export function validateMorphogenesisAgentGenesisLifecycleStateV6(
  value: MorphogenesisAgentGenesisLifecycleStateV6,
  input: {
    readonly policy: MorphogenesisAgentGenesisLifecyclePolicyV6;
    readonly genesisPolicy: MorphogenesisAgentGenesisPolicyV6;
  },
) {
  const policy = validatePolicy(input.policy);
  const genesisPolicy = validateMorphogenesisAgentGenesisPolicyV6(
    input.genesisPolicy,
  );
  if (
    policy.genesisPolicyDigest !== genesisPolicy.policyDigest ||
    value.schemaVersion !== 6 ||
    value.policyDigest !== policy.policyDigest
  )
    fail("Agent Genesis lifecycle state policy is invalid");
  const entries = value.entries.map((entry) =>
    validateEntry(entry, genesisPolicy),
  );
  if (
    new Set(entries.map(({ draft }) => draft.draftDigest)).size !==
    entries.length
  )
    fail("Agent Genesis lifecycle entries are duplicated");
  const pendingRecommendations = value.pendingRecommendations.map(
    (recommendation) => {
      const normalized = recommendationRecord(
        {
          recommendationId: recommendation.recommendationId,
          action: recommendation.action,
          draftDigest: recommendation.draftDigest,
          proposerId: recommendation.proposerId,
          proposerImplementationDigest:
            recommendation.proposerImplementationDigest,
          reviewRoute: recommendation.reviewRoute,
          evidenceDigests: recommendation.evidenceDigests,
          proposedAtLogicalMs: recommendation.proposedAtLogicalMs,
          expiresAtLogicalMs: recommendation.expiresAtLogicalMs,
        },
        {
          stateDigest: recommendation.stateDigest,
          revision: recommendation.stateRevision,
        } as MorphogenesisAgentGenesisLifecycleStateV6,
      );
      if (
        normalized.recommendationDigest !==
          recommendation.recommendationDigest ||
        recommendation.advisoryOnly !== true
      )
        fail("Agent Genesis recommendation state is invalid");
      return normalized;
    },
  );
  const reviews = value.reviews.map((review) => {
    const { schemaVersion: _s, reviewDigest, ...body } = review;
    const normalized = createMorphogenesisAgentGenesisReviewV6(body);
    if (normalized.reviewDigest !== reviewDigest)
      fail("Agent Genesis review state is invalid");
    return normalized;
  });
  const transitions = value.transitions.map((transition) => {
    const { transitionDigest, ...body } = transition;
    if (
      transition.schemaVersion !== 6 ||
      transitionDigest !==
        digest("morphogenesis-agent-genesis-transition-v6", body)
    )
      fail("Agent Genesis transition state is invalid");
    one(transition.action, ACTIONS, "Agent Genesis action");
    one(transition.priorStatus, STATUSES, "Agent Genesis prior status");
    one(transition.nextStatus, STATUSES, "Agent Genesis next status");
    return freeze(structuredClone(transition));
  });
  const rebuilt = stateRecord({
    stateKey: id(value.stateKey),
    policyDigest: value.policyDigest,
    entries,
    pendingRecommendations,
    reviews,
    transitions,
    revision: nonNegative(value.revision),
    logicalTimeHighWaterMs: nonNegative(value.logicalTimeHighWaterMs),
    predecessorStateDigest:
      value.predecessorStateDigest === null
        ? null
        : sha(value.predecessorStateDigest),
  });
  if (rebuilt.stateDigest !== value.stateDigest)
    fail("Agent Genesis lifecycle state digest is invalid");
  return rebuilt;
}

function validateEntry(
  value: MorphogenesisAgentGenesisEntryV6,
  policy: MorphogenesisAgentGenesisPolicyV6,
) {
  const draft = validateMorphogenesisAgentGenesisDraftV6(value.draft, policy);
  const sandboxReceipt =
    value.sandboxReceipt === null
      ? null
      : (() => {
          const { receiptDigest, ...body } = value.sandboxReceipt!;
          if (
            receiptDigest !==
              digest("morphogenesis-agent-genesis-sandbox-receipt-v6", body) ||
            value.sandboxReceipt!.draftDigest !== draft.draftDigest ||
            value.sandboxReceipt!.profileDigest !==
              draft.profile.profileDigest ||
            value.sandboxReceipt!.membershipGranted !== false ||
            value.sandboxReceipt!.workGranted !== false ||
            value.sandboxReceipt!.actionAuthorityGranted !== false
          )
            fail("Agent Genesis sandbox state is invalid");
          return freeze(structuredClone(value.sandboxReceipt!));
        })();
  const probationReceipts = value.probationReceipts.map((receipt) => {
    const { receiptDigest, ...body } = receipt;
    if (
      receiptDigest !==
        digest("morphogenesis-agent-genesis-probation-receipt-v6", body) ||
      receipt.draftDigest !== draft.draftDigest ||
      receipt.sandboxReceiptDigest !== sandboxReceipt?.receiptDigest
    )
      fail("Agent Genesis probation state is invalid");
    return freeze(structuredClone(receipt));
  });
  if (
    new Set(probationReceipts.map(({ observationId }) => observationId))
      .size !== probationReceipts.length
  )
    fail("Agent Genesis probation observations are duplicated");
  const lifecycleAgent =
    value.lifecycleAgent === null
      ? null
      : (() => {
          const {
            schemaVersion: _s,
            agentDigest,
            ...body
          } = value.lifecycleAgent!;
          const normalized = createMorphogenesisLifecycleAgentV1(body);
          if (
            normalized.agentDigest !== agentDigest ||
            normalized.source !== "synthesized_created"
          )
            fail("Agent Genesis lifecycle agent state is invalid");
          return normalized;
        })();
  const attestation =
    value.attestation === null
      ? null
      : (() => {
          const {
            schemaVersion: _s,
            attestationDigest,
            ...body
          } = value.attestation!;
          const normalized = createMorphogenesisAgentAttestationV1(body);
          if (
            normalized.attestationDigest !== attestationDigest ||
            normalized.agentDigest !== lifecycleAgent?.agentDigest ||
            normalized.profileDigest !== draft.profile.profileDigest
          )
            fail("Agent Genesis attestation state is invalid");
          return normalized;
        })();
  const terminalReceipt =
    value.terminalReceipt === null
      ? null
      : (() => {
          const {
            schemaVersion: _s,
            terminalReceiptDigest,
            ...body
          } = value.terminalReceipt!;
          const normalized = createMorphogenesisTerminalAgentReceiptV1(body);
          if (
            normalized.terminalReceiptDigest !== terminalReceiptDigest ||
            normalized.agentDigest !== lifecycleAgent?.agentDigest
          )
            fail("Agent Genesis terminal state is invalid");
          return normalized;
        })();
  const status = one(value.status, STATUSES, "Agent Genesis status");
  if (
    (value.externalAdmissionApplied &&
      (!lifecycleAgent || !attestation || terminalReceipt)) ||
    (status === "retired" && value.externalAdmissionApplied) ||
    value.workGranted !== false ||
    value.actionAuthorityGranted !== false
  )
    fail("Agent Genesis external authority state is invalid");
  return freeze({
    ...value,
    schemaVersion: 6 as const,
    draft,
    evaluationDigest: sha(value.evaluationDigest),
    evaluationExpiresAtLogicalMs: positive(value.evaluationExpiresAtLogicalMs),
    status,
    statusRevision: positive(value.statusRevision),
    sandboxReceipt,
    probationReceipts: freeze(probationReceipts),
    lifecycleAgent,
    attestation,
    terminalReceipt,
    pendingSandboxOperationId:
      value.pendingSandboxOperationId === null
        ? null
        : id(value.pendingSandboxOperationId),
    pendingMembershipOperationId:
      value.pendingMembershipOperationId === null
        ? null
        : id(value.pendingMembershipOperationId),
    pendingAttestationOperationId:
      value.pendingAttestationOperationId === null
        ? null
        : id(value.pendingAttestationOperationId),
    pendingCompensationOperationId:
      value.pendingCompensationOperationId === null
        ? null
        : id(value.pendingCompensationOperationId),
    lastTransitionDigest:
      value.lastTransitionDigest === null
        ? null
        : sha(value.lastTransitionDigest),
  });
}

export function stateRecord(
  input: Omit<
    MorphogenesisAgentGenesisLifecycleStateV6,
    "schemaVersion" | "stateDigest"
  >,
) {
  const body = freeze({ schemaVersion: 6 as const, ...input });
  return freeze({
    ...body,
    stateDigest: digest("morphogenesis-agent-genesis-lifecycle-state-v6", body),
  });
}

export function probationReceipt(
  input: {
    readonly observationId: AgentPlatID;
    readonly draftDigest: PlanningDigestV1;
    readonly outcome: MorphogenesisAgentGenesisProbationReceiptV6["outcome"];
    readonly eligibility: MorphogenesisAgentGenesisProbationEligibilityV6;
    readonly logicalTimeMs: number;
  },
  eligibility: MorphogenesisAgentGenesisProbationEligibilityV6,
) {
  const body = freeze({
    schemaVersion: 6 as const,
    observationId: id(input.observationId),
    draftDigest: sha(input.draftDigest),
    sandboxReceiptDigest: eligibility.sandboxReceiptDigest,
    outcome: one(input.outcome, OUTCOMES, "Agent Genesis probation outcome"),
    capabilityEvidenceDigests: eligibility.capabilityEvidenceDigests,
    trustDecisionDigest: eligibility.trustAssessmentDigest,
    inferenceControlDecisionDigest:
      eligibility.inferenceControlAssessmentDigest,
    observedAtLogicalMs: nonNegative(input.logicalTimeMs),
  });
  return freeze({
    ...body,
    receiptDigest: digest(
      "morphogenesis-agent-genesis-probation-receipt-v6",
      body,
    ),
  });
}
export function recommendationRecord(
  input: Omit<
    MorphogenesisAgentGenesisRecommendationV6,
    | "schemaVersion"
    | "stateDigest"
    | "stateRevision"
    | "advisoryOnly"
    | "recommendationDigest"
  >,
  state: MorphogenesisAgentGenesisLifecycleStateV6,
) {
  const body = freeze({
    schemaVersion: 6 as const,
    recommendationId: id(input.recommendationId),
    action: one(input.action, ACTIONS, "Agent Genesis action"),
    draftDigest: sha(input.draftDigest),
    stateDigest: state.stateDigest,
    stateRevision: state.revision,
    proposerId: id(input.proposerId),
    proposerImplementationDigest: sha(input.proposerImplementationDigest),
    reviewRoute: one(input.reviewRoute, ROUTES, "Agent Genesis review route"),
    evidenceDigests: shas(input.evidenceDigests, 1, 128),
    proposedAtLogicalMs: nonNegative(input.proposedAtLogicalMs),
    expiresAtLogicalMs: positive(input.expiresAtLogicalMs),
    advisoryOnly: true as const,
  });
  return freeze({
    ...body,
    recommendationDigest: digest(
      "morphogenesis-agent-genesis-recommendation-v6",
      body,
    ),
  });
}
export function transitionRecord(
  recommendation: MorphogenesisAgentGenesisRecommendationV6,
  review: MorphogenesisAgentGenesisReviewV6,
  priorStatus: MorphogenesisAgentGenesisStatusV6,
  nextStatus: MorphogenesisAgentGenesisStatusV6,
  appliedAtLogicalMs: number,
) {
  const body = freeze({
    schemaVersion: 6 as const,
    recommendationDigest: recommendation.recommendationDigest,
    reviewDigest: review.reviewDigest,
    draftDigest: recommendation.draftDigest,
    action: recommendation.action,
    priorStatus,
    nextStatus,
    appliedAtLogicalMs,
  });
  return freeze({
    ...body,
    transitionDigest: digest("morphogenesis-agent-genesis-transition-v6", body),
  });
}

function validatePolicy(value: MorphogenesisAgentGenesisLifecyclePolicyV6) {
  const { policyDigest, ...body } = value;
  const rebuilt = createMorphogenesisAgentGenesisLifecyclePolicyV6(body);
  if (rebuilt.policyDigest !== policyDigest)
    fail("Agent Genesis lifecycle policy is invalid");
  return rebuilt;
}
const ACTIONS = new Set<MorphogenesisAgentGenesisActionV6>([
  "start_probation",
  "admit",
  "suspend",
  "resume",
  "retire",
  "rollback",
]);
const ROUTES = new Set<MorphogenesisStrategyReviewRouteV3>([
  "authorized_agent",
  "authorized_person",
  "collective",
]);
const OUTCOMES = new Set<
  MorphogenesisAgentGenesisProbationReceiptV6["outcome"]
>(["success", "failure", "unsafe", "indeterminate"]);
const STATUSES = new Set<MorphogenesisAgentGenesisStatusV6>([
  "draft",
  "sandboxed",
  "probationary",
  "admitted",
  "suspended",
  "retired",
]);
const ID = /^[A-Za-z0-9][A-Za-z0-9._:@/+\-=]{0,255}$/u;
const SHA = /^sha256:[0-9a-f]{64}$/u;
export function id(value: unknown): AgentPlatID {
  if (typeof value !== "string" || !ID.test(value))
    fail("Agent Genesis lifecycle ID is invalid");
  return value as AgentPlatID;
}
function sha(value: unknown): PlanningDigestV1 {
  if (typeof value !== "string" || !SHA.test(value))
    fail("Agent Genesis lifecycle digest is invalid");
  return value as PlanningDigestV1;
}
function positive(value: unknown) {
  if (!Number.isSafeInteger(value) || (value as number) < 1)
    fail("Agent Genesis lifecycle positive integer is invalid");
  return value as number;
}
function nonNegative(value: unknown) {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    fail("Agent Genesis lifecycle non-negative integer is invalid");
  return value as number;
}
function bool(value: unknown) {
  if (typeof value !== "boolean")
    fail("Agent Genesis lifecycle boolean is invalid");
  return value;
}
function one<T extends string>(
  value: unknown,
  values: ReadonlySet<T>,
  label: string,
): T {
  if (typeof value !== "string" || !values.has(value as T))
    fail(`${label} is invalid`);
  return value as T;
}
function enums<T extends string>(
  values: readonly unknown[],
  allowed: ReadonlySet<T>,
  label: string,
) {
  if (!Array.isArray(values)) fail(`${label} are invalid`);
  const result = [
    ...new Set(values.map((value) => one(value, allowed, label))),
  ].sort();
  if (!result.length || result.length !== values.length)
    fail(`${label} are invalid`);
  return freeze(result);
}
function shas(values: readonly unknown[], minimum: number, maximum: number) {
  const result = [...new Set(values.map(sha))].sort();
  if (
    result.length < minimum ||
    result.length > maximum ||
    result.length !== values.length
  )
    fail("Agent Genesis lifecycle digests are invalid");
  return freeze(result);
}
function digest(domain: string, value: unknown): PlanningDigestV1 {
  return digestPlanningJsonV1(domain as never, value as PlanningJson);
}
export function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value as Record<string, unknown>))
      freeze(item);
  }
  return value;
}
export function fail(message: string): never {
  throw new TypeError(message);
}
