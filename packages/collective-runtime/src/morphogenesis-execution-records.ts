import {
  digestPlanningJsonV1,
  type PlanningDigestDomainV1,
  type PlanningDigestV1,
  type PlanningJson,
} from "@agentplat/collective-planning";
import type { AgentPlatID } from "@agentplat/core";
import type {
  MorphogenesisAgentAttestationV1,
  MorphogenesisCandidateSearchRequestV1,
  MorphogenesisCandidateSearchResultV1,
  MorphogenesisExecutionEventV1,
  MorphogenesisExecutionRecordV1,
  MorphogenesisExistingCandidateV1,
  MorphogenesisLifecycleAgentV1,
  MorphogenesisSuccessorTeamReceiptV1,
} from "./morphogenesis-execution.js";
import {
  createMorphogenesisAuthorityFenceReceiptV1,
  createMorphogenesisContinuityReceiptV1,
  createMorphogenesisTerminalAgentReceiptV1,
} from "./morphogenesis-retirement.js";
import {
  validateMorphogenesisSupersessionBindingV1,
  validateMorphogenesisSupersessionReceiptV1,
} from "./morphogenesis-supersession.js";
import { validateMorphogenesisScopeV1 } from "./morphogenesis-validation.js";

export function validateMorphogenesisExecutionRecordV1(
  input: unknown,
): MorphogenesisExecutionRecordV1 {
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail("Morphogenesis execution record must be an object");
  const value = input as Record<string, unknown>;
  const expected = [
    "activation",
    "agent",
    "attestation",
    "branch",
    "budgetReleaseDigest",
    "budgetReservationDigest",
    "budgetReservationId",
    "continuity",
    "decisionDigest",
    "events",
    "expectedMorphologyEpoch",
    "fence",
    "logicalTimeHighWaterMs",
    "morphologyHeadStateKey",
    "pendingOperation",
    "phase",
    "positionDigest",
    "predecessorRecordDigest",
    "profile",
    "profileCertificationDigest",
    "proposalDigest",
    "receipt",
    "recordDigest",
    "requiredCapabilityKeys",
    "resultingSnapshotDigest",
    "revision",
    "schemaVersion",
    "scope",
    "searchRequest",
    "searchResult",
    "selectedCandidate",
    "stateKey",
    "team",
    "terminalAgent",
    "targetDigest",
    ...(Object.hasOwn(value, "supersession") ? ["supersession"] : []),
    ...(Object.hasOwn(value, "supersessionReceipt")
      ? ["supersessionReceipt"]
      : []),
  ].sort();
  if (
    Object.getOwnPropertySymbols(input).length > 0 ||
    Object.keys(value).sort().join(",") !== expected.join(",") ||
    value.schemaVersion !== 1
  )
    fail(
      `Morphogenesis execution record fields or schema are invalid: ${Object.keys(
        value,
      )
        .sort()
        .join(",")}`,
    );
  const { schemaVersion: _schema, recordDigest, ...body } = value;
  const result = createRecord(
    body as unknown as Omit<
      MorphogenesisExecutionRecordV1,
      "schemaVersion" | "recordDigest"
    >,
  );
  if (recordDigest !== result.recordDigest)
    fail("Morphogenesis execution record digest is invalid");
  return result;
}

export function createMorphogenesisCandidateSearchRequestV1(
  input: Omit<
    MorphogenesisCandidateSearchRequestV1,
    "schemaVersion" | "requestDigest"
  >,
): MorphogenesisCandidateSearchRequestV1 {
  const body = freeze({
    schemaVersion: 1 as const,
    requestId: id(input.requestId, "candidate search request ID"),
    scopeDigest: sha(input.scopeDigest, "candidate search scope digest"),
    positionDigest: sha(
      input.positionDigest,
      "candidate search position digest",
    ),
    requiredCapabilityKeys: ids(
      input.requiredCapabilityKeys,
      "candidate search capabilities",
      1,
      256,
    ),
    membershipConfigurationDigest: sha(
      input.membershipConfigurationDigest,
      "candidate search membership digest",
    ),
    membershipEpoch: positive(
      input.membershipEpoch,
      "candidate search membership epoch",
    ),
    viewId: id(input.viewId, "candidate view ID"),
    viewDigest: sha(input.viewDigest, "candidate view digest"),
    searchLimit: boundedPositive(
      input.searchLimit,
      "candidate search limit",
      100_000,
    ),
    requestedAtLogicalMs: nonNegative(
      input.requestedAtLogicalMs,
      "candidate search time",
    ),
    expiresAtLogicalMs: positive(
      input.expiresAtLogicalMs,
      "candidate search expiry",
    ),
  });
  if (body.expiresAtLogicalMs <= body.requestedAtLogicalMs)
    fail("candidate search validity is invalid");
  return freeze({
    ...body,
    requestDigest: digest("morphogenesis-candidate-search-request", body),
  });
}

export function createMorphogenesisExistingCandidateV1(
  input: Omit<
    MorphogenesisExistingCandidateV1,
    "schemaVersion" | "candidateDigest"
  >,
): MorphogenesisExistingCandidateV1 {
  const body = freeze({
    schemaVersion: 1 as const,
    candidateId: id(input.candidateId, "candidate ID"),
    agentId: id(input.agentId, "candidate agent ID"),
    peerId: id(input.peerId, "candidate peer ID"),
    instanceId: id(input.instanceId, "candidate instance ID"),
    lineageDigest: sha(input.lineageDigest, "candidate lineage digest"),
    capabilityKeys: ids(input.capabilityKeys, "candidate capabilities", 1, 256),
    sourceEvidenceDigest: sha(
      input.sourceEvidenceDigest,
      "candidate source evidence digest",
    ),
    membershipConfigurationDigest: sha(
      input.membershipConfigurationDigest,
      "candidate membership digest",
    ),
    membershipEpoch: positive(
      input.membershipEpoch,
      "candidate membership epoch",
    ),
    locallyEvaluatedScoreMicros: nonNegative(
      input.locallyEvaluatedScoreMicros,
      "candidate score",
    ),
    budgetUnits: positive(input.budgetUnits, "candidate budget"),
    observedAtLogicalMs: nonNegative(
      input.observedAtLogicalMs,
      "candidate observation time",
    ),
    validUntilLogicalMs: positive(
      input.validUntilLogicalMs,
      "candidate validity",
    ),
  });
  if (body.validUntilLogicalMs <= body.observedAtLogicalMs)
    fail("candidate validity is invalid");
  return freeze({
    ...body,
    candidateDigest: digest("morphogenesis-existing-candidate", body),
  });
}

export function createMorphogenesisCandidateSearchResultV1(
  input: Omit<
    MorphogenesisCandidateSearchResultV1,
    "schemaVersion" | "resultDigest"
  >,
  request: MorphogenesisCandidateSearchRequestV1,
): MorphogenesisCandidateSearchResultV1 {
  const candidates = input.candidates
    .map((item) => createMorphogenesisExistingCandidateV1(stripDigest(item)))
    .sort(candidateOrder);
  if (
    new Set(candidates.map(({ candidateId }) => candidateId)).size !==
      candidates.length ||
    candidates.length > request.searchLimit
  )
    fail("candidate search result is duplicated or oversized");
  const body = freeze({
    schemaVersion: 1 as const,
    requestDigest: sha(input.requestDigest, "candidate search request digest"),
    status: input.status,
    completeWithinDeclaredView: input.completeWithinDeclaredView,
    searchedCandidateCount: nonNegative(
      input.searchedCandidateCount,
      "searched candidate count",
    ),
    candidates: freeze(candidates),
    observedAtLogicalMs: nonNegative(
      input.observedAtLogicalMs,
      "search result time",
    ),
  });
  if (
    body.requestDigest !== request.requestDigest ||
    body.searchedCandidateCount > request.searchLimit ||
    body.observedAtLogicalMs < request.requestedAtLogicalMs ||
    body.observedAtLogicalMs >= request.expiresAtLogicalMs ||
    (body.status === "eligible_candidates") !== candidates.length > 0 ||
    (body.status === "incomplete_bounded_view") ===
      body.completeWithinDeclaredView ||
    (body.status === "no_eligible_candidate_in_bounded_view" &&
      !body.completeWithinDeclaredView)
  )
    fail("candidate search result binding is invalid");
  for (const candidate of candidates)
    if (
      candidate.membershipConfigurationDigest !==
        request.membershipConfigurationDigest ||
      candidate.membershipEpoch !== request.membershipEpoch ||
      candidate.observedAtLogicalMs > body.observedAtLogicalMs ||
      body.observedAtLogicalMs >= candidate.validUntilLogicalMs ||
      request.requiredCapabilityKeys.some(
        (key) => !candidate.capabilityKeys.includes(key),
      )
    )
      fail("candidate is stale, ineligible or membership-invalid");
  return freeze({
    ...body,
    resultDigest: digest("morphogenesis-candidate-search-result", body),
  });
}

export function validateSearchResult(
  input: MorphogenesisCandidateSearchResultV1,
  request: MorphogenesisCandidateSearchRequestV1,
): MorphogenesisCandidateSearchResultV1 {
  const { schemaVersion: _schema, resultDigest, ...body } = input;
  const result = createMorphogenesisCandidateSearchResultV1(body, request);
  if (resultDigest !== result.resultDigest)
    fail("candidate search result digest is invalid");
  return result;
}

export function candidateOrder(
  left: MorphogenesisExistingCandidateV1,
  right: MorphogenesisExistingCandidateV1,
): number {
  return (
    right.locallyEvaluatedScoreMicros - left.locallyEvaluatedScoreMicros ||
    left.budgetUnits - right.budgetUnits ||
    left.candidateDigest.localeCompare(right.candidateDigest)
  );
}
export function validateLifecycleAgent(
  input: MorphogenesisLifecycleAgentV1,
): MorphogenesisLifecycleAgentV1 {
  const body = freeze({
    schemaVersion: 1 as const,
    agentId: id(input.agentId, "lifecycle agent ID"),
    peerId: id(input.peerId, "lifecycle peer ID"),
    instanceId: id(input.instanceId, "lifecycle instance ID"),
    lineageDigest: sha(input.lineageDigest, "lifecycle lineage digest"),
    capabilityKeys: ids(input.capabilityKeys, "lifecycle capabilities", 1, 256),
    roleDefinitionDigest: sha(
      input.roleDefinitionDigest,
      "lifecycle role digest",
    ),
    membershipConfigurationDigest: sha(
      input.membershipConfigurationDigest,
      "lifecycle membership digest",
    ),
    membershipEpoch: positive(
      input.membershipEpoch,
      "lifecycle membership epoch",
    ),
    source: input.source,
  });
  if (
    !new Set([
      "existing",
      "catalog_created",
      "derived_created",
      "synthesized_created",
    ]).has(body.source)
  )
    fail("lifecycle agent source is invalid");
  const result = freeze({
    ...body,
    agentDigest: digest("morphogenesis-lifecycle-agent", body),
  });
  if (input.agentDigest !== result.agentDigest)
    fail("lifecycle agent digest is invalid");
  return result;
}

export function createMorphogenesisLifecycleAgentV1(
  input: Omit<MorphogenesisLifecycleAgentV1, "schemaVersion" | "agentDigest">,
): MorphogenesisLifecycleAgentV1 {
  const partial = {
    schemaVersion: 1 as const,
    ...input,
    agentDigest: "sha256:" + "0".repeat(64),
  } as MorphogenesisLifecycleAgentV1;
  const body = { ...partial };
  delete (body as { agentDigest?: string }).agentDigest;
  return freeze({
    ...body,
    agentDigest: digest("morphogenesis-lifecycle-agent", body),
  }) as MorphogenesisLifecycleAgentV1;
}
export function createMorphogenesisAgentAttestationV1(
  input: Omit<
    MorphogenesisAgentAttestationV1,
    "schemaVersion" | "attestationDigest"
  >,
): MorphogenesisAgentAttestationV1 {
  const body = freeze({
    schemaVersion: 1 as const,
    operationId: id(input.operationId, "attestation operation ID"),
    agentDigest: sha(input.agentDigest, "attestation agent digest"),
    profileDigest:
      input.profileDigest === null
        ? null
        : sha(input.profileDigest, "attestation profile digest"),
    runtimeAttestationDigest: sha(
      input.runtimeAttestationDigest,
      "runtime attestation digest",
    ),
    capabilityAssessmentDigests: digests(
      input.capabilityAssessmentDigests,
      "capability assessment digests",
      1,
      128,
    ),
    eligibilityEvidenceDigests: digests(
      input.eligibilityEvidenceDigests,
      "eligibility evidence digests",
      1,
      128,
    ),
    attestedAtLogicalMs: nonNegative(
      input.attestedAtLogicalMs,
      "attestation time",
    ),
    validUntilLogicalMs: positive(
      input.validUntilLogicalMs,
      "attestation validity",
    ),
  });
  if (body.validUntilLogicalMs <= body.attestedAtLogicalMs)
    fail("attestation validity is invalid");
  return freeze({
    ...body,
    attestationDigest: digest("morphogenesis-agent-attestation", body),
  });
}
export function validateAttestation(
  input: MorphogenesisAgentAttestationV1,
): MorphogenesisAgentAttestationV1 {
  const result = createMorphogenesisAgentAttestationV1(stripDigest(input));
  if (input.attestationDigest !== result.attestationDigest)
    fail("agent attestation digest is invalid");
  return result;
}
export function createMorphogenesisSuccessorTeamReceiptV1(
  input: Omit<
    MorphogenesisSuccessorTeamReceiptV1,
    "schemaVersion" | "receiptDigest"
  >,
): MorphogenesisSuccessorTeamReceiptV1 {
  const body = freeze({
    schemaVersion: 1 as const,
    operationId: id(input.operationId, "Team operation ID"),
    agentDigest: sha(input.agentDigest, "Team agent digest"),
    teamId: id(input.teamId, "Team ID"),
    teamEpoch: positive(input.teamEpoch, "Team epoch"),
    teamProposalDigest: sha(input.teamProposalDigest, "Team proposal digest"),
    jointWorkContractDigest: sha(
      input.jointWorkContractDigest,
      "joint Work Contract digest",
    ),
    individualWorkContractDigests: digests(
      input.individualWorkContractDigests,
      "individual Work Contract digests",
      1,
      1_024,
    ),
    executionStateDigest: sha(
      input.executionStateDigest,
      "successor execution state digest",
    ),
    retainedArtifactDigests: digests(
      input.retainedArtifactDigests,
      "retained execution artifacts",
      0,
      4_096,
    ),
    invalidatedCausalClosureDigests: digests(
      input.invalidatedCausalClosureDigests,
      "invalidated causal closure",
      0,
      4_096,
    ),
    activatedAtLogicalMs: nonNegative(
      input.activatedAtLogicalMs,
      "Team activation time",
    ),
  });
  return freeze({
    ...body,
    receiptDigest: digest("morphogenesis-successor-team-receipt", body),
  });
}
export function validateTeamReceipt(
  input: MorphogenesisSuccessorTeamReceiptV1,
): MorphogenesisSuccessorTeamReceiptV1 {
  const result = createMorphogenesisSuccessorTeamReceiptV1(stripDigest(input));
  if (input.receiptDigest !== result.receiptDigest)
    fail("successor Team receipt digest is invalid");
  return result;
}
export function createRecord(
  input: Omit<
    MorphogenesisExecutionRecordV1,
    "schemaVersion" | "recordDigest"
  > & { recordDigest?: undefined },
): MorphogenesisExecutionRecordV1 {
  const { recordDigest: _ignored, ...value } = input;
  validateSupersessionState(value);
  const body = freeze({
    schemaVersion: 1 as const,
    ...value,
    stateKey: id(value.stateKey, "execution state key"),
    scope: validateMorphogenesisScopeV1(value.scope),
    proposalDigest: sha(value.proposalDigest, "execution proposal digest"),
    targetDigest: sha(value.targetDigest, "execution target digest"),
    decisionDigest: sha(value.decisionDigest, "execution decision digest"),
    budgetReservationDigest: sha(
      value.budgetReservationDigest,
      "execution budget reservation digest",
    ),
    budgetReservationId: id(value.budgetReservationId, "budget reservation ID"),
    budgetReleaseDigest:
      value.budgetReleaseDigest === null
        ? null
        : sha(value.budgetReleaseDigest, "budget release digest"),
    morphologyHeadStateKey: id(
      value.morphologyHeadStateKey,
      "morphology head state key",
    ),
    expectedMorphologyEpoch: positive(
      value.expectedMorphologyEpoch,
      "expected morphology epoch",
    ),
    resultingSnapshotDigest: sha(
      value.resultingSnapshotDigest,
      "resulting snapshot digest",
    ),
    positionDigest: sha(value.positionDigest, "execution position digest"),
    requiredCapabilityKeys: ids(
      value.requiredCapabilityKeys,
      "execution capability keys",
      1,
      256,
    ),
    searchRequest: createMorphogenesisCandidateSearchRequestV1(
      stripDigest(value.searchRequest),
    ),
    profileCertificationDigest:
      value.profileCertificationDigest === null
        ? null
        : sha(value.profileCertificationDigest, "profile certification digest"),
    events: validateExecutionEvents(value.events),
    revision: nonNegative(value.revision, "execution revision"),
    logicalTimeHighWaterMs: nonNegative(
      value.logicalTimeHighWaterMs,
      "execution logical time",
    ),
    predecessorRecordDigest:
      value.predecessorRecordDigest === null
        ? null
        : sha(value.predecessorRecordDigest, "execution predecessor digest"),
  });
  return freeze({
    ...body,
    recordDigest: digest("morphogenesis-execution-record", body),
  });
}
function validateSupersessionState(
  value: Omit<MorphogenesisExecutionRecordV1, "schemaVersion" | "recordDigest">,
): void {
  if (!Object.hasOwn(value, "supersession")) {
    if (
      Object.hasOwn(value, "supersessionReceipt") ||
      ["superseding", "superseded"].includes(value.phase)
    )
      fail("Supersession phase or receipt lacks its immutable binding");
    return;
  }
  const binding = validateMorphogenesisSupersessionBindingV1(
    value.supersession,
  );
  if (
    binding.executionStateKey !== value.stateKey ||
    binding.scopeDigest !== value.scope.scopeDigest ||
    binding.proposalDigest !== value.proposalDigest ||
    binding.expectedMorphologyEpoch !== value.expectedMorphologyEpoch ||
    binding.winningHead.stateKey !== value.morphologyHeadStateKey ||
    value.activation !== null ||
    value.receipt !== null ||
    !value.agent ||
    !value.team ||
    binding.startedAtLogicalMs > value.logicalTimeHighWaterMs ||
    ![
      "superseding",
      "checkpointing",
      "checkpointed",
      "fencing",
      "fenced",
      "draining",
      "detached",
      "retired",
      "releasing_budget",
      "budget_released",
      "superseded",
    ].includes(value.phase)
  )
    fail("Supersession execution binding is invalid");
  validateLifecycleAgent(value.agent);
  validateTeamReceipt(value.team);
  if (value.continuity) {
    const checked = createMorphogenesisContinuityReceiptV1(value.continuity);
    if (
      checked.continuityReceiptDigest !==
        value.continuity.continuityReceiptDigest ||
      checked.agentDigest !== value.agent.agentDigest ||
      checked.teamReceiptDigest !== value.team.receiptDigest ||
      checked.operationId !== `${value.stateKey}:checkpoint` ||
      checked.completedAtLogicalMs < binding.startedAtLogicalMs ||
      checked.completedAtLogicalMs > value.logicalTimeHighWaterMs
    )
      fail("Supersession continuity evidence is invalid");
  }
  if (value.fence) {
    const checked = createMorphogenesisAuthorityFenceReceiptV1(value.fence);
    if (
      !value.continuity ||
      checked.fenceReceiptDigest !== value.fence.fenceReceiptDigest ||
      checked.agentDigest !== value.agent.agentDigest ||
      checked.teamReceiptDigest !== value.team.receiptDigest ||
      checked.operationId !== `${value.stateKey}:fence` ||
      value.team.individualWorkContractDigests.some(
        (d) => !checked.fencedWorkContractDigests.includes(d),
      ) ||
      checked.fencedAtLogicalMs < value.continuity.completedAtLogicalMs ||
      checked.fencedAtLogicalMs > value.logicalTimeHighWaterMs
    )
      fail("Supersession fence evidence is invalid");
  }
  if (value.terminalAgent) {
    const checked = createMorphogenesisTerminalAgentReceiptV1(
      value.terminalAgent,
    );
    const existing = value.agent.source === "existing";
    if (
      !value.fence ||
      checked.terminalReceiptDigest !==
        value.terminalAgent.terminalReceiptDigest ||
      checked.agentDigest !== value.agent.agentDigest ||
      checked.disposition !== (existing ? "detached" : "retired") ||
      checked.operationId !==
        `${value.stateKey}:${existing ? "detach" : "retire"}` ||
      checked.terminatedAtLogicalMs < value.fence.fencedAtLogicalMs ||
      checked.terminatedAtLogicalMs > value.logicalTimeHighWaterMs
    )
      fail("Supersession terminal owner evidence is invalid");
  }
  if (value.phase !== "superseded") {
    if (Object.hasOwn(value, "supersessionReceipt"))
      fail("Supersession receipt precedes terminal resolution");
    return;
  }
  const receipt = validateMorphogenesisSupersessionReceiptV1(
    value.supersessionReceipt,
  );
  if (
    !value.continuity ||
    !value.fence ||
    !value.terminalAgent ||
    !value.budgetReleaseDigest ||
    value.pendingOperation !== null ||
    receipt.resolutionId !== binding.resolutionId ||
    receipt.supersessionDigest !== binding.supersessionDigest ||
    receipt.proposalDigest !== value.proposalDigest ||
    receipt.decisionDigest !== value.decisionDigest ||
    receipt.winningHeadDigest !== binding.winningHead.headDigest ||
    receipt.continuityReceiptDigest !==
      value.continuity.continuityReceiptDigest ||
    receipt.fenceReceiptDigest !== value.fence.fenceReceiptDigest ||
    receipt.terminalAgentReceiptDigest !==
      value.terminalAgent.terminalReceiptDigest ||
    receipt.budgetReleaseDigest !== value.budgetReleaseDigest ||
    receipt.resolvedAtLogicalMs < binding.startedAtLogicalMs ||
    receipt.resolvedAtLogicalMs > value.logicalTimeHighWaterMs
  )
    fail("Supersession terminal receipt binding is invalid");
}

export function createExecutionEvent(
  input: Omit<MorphogenesisExecutionEventV1, "schemaVersion" | "eventDigest">,
): MorphogenesisExecutionEventV1 {
  const body = freeze({
    schemaVersion: 1 as const,
    sequence: positive(input.sequence, "execution event sequence"),
    phase: input.phase,
    outcome: input.outcome,
    operationId:
      input.operationId === null
        ? null
        : id(input.operationId, "execution event operation ID"),
    evidenceDigests: digests(
      input.evidenceDigests,
      "execution event evidence",
      0,
      32,
    ),
    logicalTimeMs: nonNegative(
      input.logicalTimeMs,
      "execution event logical time",
    ),
    previousEventDigest:
      input.previousEventDigest === null
        ? null
        : sha(input.previousEventDigest, "execution event predecessor"),
  });
  return freeze({
    ...body,
    eventDigest: digest("morphogenesis-execution-event", body),
  });
}
function validateExecutionEvents(
  input: readonly MorphogenesisExecutionEventV1[],
): readonly MorphogenesisExecutionEventV1[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 512)
    fail("execution event history is invalid");
  const result = input.map((event, index) => {
    const { schemaVersion, eventDigest, ...body } = event;
    if (
      schemaVersion !== 1 ||
      event.sequence !== index + 1 ||
      event.previousEventDigest !==
        (index === 0 ? null : input[index - 1]!.eventDigest)
    )
      fail("execution event lineage is invalid");
    const rebuilt = createExecutionEvent(body);
    if (rebuilt.eventDigest !== eventDigest)
      fail("execution event digest is invalid");
    return rebuilt;
  });
  return freeze(result);
}
function stripDigest<T extends object>(
  input: T,
): Omit<
  T,
  | "candidateDigest"
  | "requestDigest"
  | "resultDigest"
  | "attestationDigest"
  | "receiptDigest"
> {
  const clone = { ...input } as Record<string, unknown>;
  for (const key of [
    "candidateDigest",
    "requestDigest",
    "resultDigest",
    "attestationDigest",
    "receiptDigest",
  ])
    delete clone[key];
  return clone as never;
}
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:@/+=-]{0,255}$/u;
const DIGEST = /^sha256:[0-9a-f]{64}$/u;
function id(value: unknown, label: string): AgentPlatID {
  if (typeof value !== "string" || !IDENTIFIER.test(value))
    fail(`${label} is invalid`);
  return value as AgentPlatID;
}
function sha(value: unknown, label: string): PlanningDigestV1 {
  if (typeof value !== "string" || !DIGEST.test(value))
    fail(`${label} is invalid`);
  return value as PlanningDigestV1;
}
function positive(value: unknown, label: string): number {
  const result = nonNegative(value, label);
  if (result < 1) fail(`${label} is invalid`);
  return result;
}
function boundedPositive(value: unknown, label: string, max: number): number {
  const result = positive(value, label);
  if (result > max) fail(`${label} is too large`);
  return result;
}
function nonNegative(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    fail(`${label} is invalid`);
  return value as number;
}
function ids(
  input: readonly unknown[],
  label: string,
  minimum: number,
  maximum: number,
): readonly string[] {
  if (!Array.isArray(input) || input.length < minimum || input.length > maximum)
    fail(`${label} count is invalid`);
  const result = input
    .map((value) => {
      if (typeof value !== "string" || !IDENTIFIER.test(value))
        fail(`${label} value is invalid`);
      return value;
    })
    .sort();
  if (new Set(result).size !== result.length)
    fail(`${label} contain duplicates`);
  return freeze(result);
}
function digests(
  input: readonly unknown[],
  label: string,
  minimum: number,
  maximum: number,
): readonly PlanningDigestV1[] {
  if (!Array.isArray(input) || input.length < minimum || input.length > maximum)
    fail(`${label} count is invalid`);
  const result = input.map((value) => sha(value, label)).sort();
  if (new Set(result).size !== result.length)
    fail(`${label} contain duplicates`);
  return freeze(result);
}
function digest(
  domain: PlanningDigestDomainV1,
  value: unknown,
): PlanningDigestV1 {
  return digestPlanningJsonV1(domain, value as PlanningJson);
}
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.getOwnPropertyNames(value))
      freeze((value as Record<string, unknown>)[key]);
  }
  return value;
}
export function immutable<T>(value: T): T {
  return freeze(structuredClone(value));
}
export function fail(message: string): never {
  throw new TypeError(message);
}
