import type { PlanningDigestV1 } from "@agentplat/collective-planning";
import type { AgentPlatID } from "@agentplat/core";
import type { MorphogenesisStrategyReviewRouteV3 } from "./morphogenesis-strategy-governance.js";
import type {
  MorphogenesisAgentAttestationPortV1,
  MorphogenesisAgentAttestationV1,
  MorphogenesisAgentLifecyclePortV1,
  MorphogenesisLifecycleAgentV1,
} from "./morphogenesis-execution.js";
import type { MorphogenesisScopeV1 } from "./morphogenesis-contracts.js";
import type {
  MorphogenesisAgentRetirementPortV1,
  MorphogenesisAuthorityFenceReceiptV1,
  MorphogenesisTerminalAgentReceiptV1,
} from "./morphogenesis-retirement.js";
import {
  type MorphogenesisAgentGenesisSandboxRuntimeV6,
  validateMorphogenesisAgentGenesisDraftV6,
  validateMorphogenesisAgentGenesisEvaluationV6,
  validateMorphogenesisAgentGenesisPolicyV6,
  type MorphogenesisAgentGenesisDraftV6,
  type MorphogenesisAgentGenesisEvaluationV6,
  type MorphogenesisAgentGenesisPolicyV6,
  type MorphogenesisAgentGenesisSandboxReceiptV6,
} from "./morphogenesis-agent-genesis.js";
import {
  validateMorphogenesisAgentGenesisProbationEligibilityV6,
  type MorphogenesisAgentGenesisProbationEligibilityV6,
} from "./morphogenesis-agent-genesis-integrations.js";
import {
  createMorphogenesisAgentGenesisReviewV6,
  fail,
  freeze,
  id,
  probationReceipt,
  recommendationRecord,
  stateRecord,
  transitionRecord,
  validateMorphogenesisAgentGenesisLifecyclePolicyV6,
} from "./morphogenesis-agent-genesis-lifecycle-records.js";

export {
  createMorphogenesisAgentGenesisLifecyclePolicyV6,
  createMorphogenesisAgentGenesisReviewV6,
  validateMorphogenesisAgentGenesisLifecyclePolicyV6,
  validateMorphogenesisAgentGenesisLifecycleStateV6,
  validateMorphogenesisAgentGenesisRecommendationV6,
} from "./morphogenesis-agent-genesis-lifecycle-records.js";
export { InMemoryMorphogenesisAgentGenesisLifecycleStoreV6 } from "./morphogenesis-agent-genesis-lifecycle-store.js";

export type MorphogenesisAgentGenesisStatusV6 =
  "draft" | "sandboxed" | "probationary" | "admitted" | "suspended" | "retired";
export type MorphogenesisAgentGenesisActionV6 =
  "start_probation" | "admit" | "suspend" | "resume" | "retire" | "rollback";

export interface MorphogenesisAgentGenesisLifecyclePolicyV6 {
  readonly schemaVersion: 6;
  readonly policyId: AgentPlatID;
  readonly policyVersion: number;
  readonly genesisPolicyDigest: PlanningDigestV1;
  readonly allowedActions: readonly MorphogenesisAgentGenesisActionV6[];
  readonly allowedReviewRoutes: readonly MorphogenesisStrategyReviewRouteV3[];
  readonly requireIndependentReviewer: boolean;
  readonly maximumProbationObservations: number;
  readonly minimumProbationObservations: number;
  readonly minimumProbationSuccesses: number;
  readonly maximumUnsafeObservations: number;
  readonly maximumPendingRecommendations: number;
  readonly maximumHistory: number;
  readonly maximumCommitAttempts: number;
  readonly policyDigest: PlanningDigestV1;
}

export interface MorphogenesisAgentGenesisProbationReceiptV6 {
  readonly schemaVersion: 6;
  readonly observationId: AgentPlatID;
  readonly draftDigest: PlanningDigestV1;
  readonly sandboxReceiptDigest: PlanningDigestV1;
  readonly outcome: "success" | "failure" | "unsafe" | "indeterminate";
  readonly capabilityEvidenceDigests: readonly PlanningDigestV1[];
  readonly trustDecisionDigest: PlanningDigestV1;
  readonly inferenceControlDecisionDigest: PlanningDigestV1;
  readonly observedAtLogicalMs: number;
  readonly receiptDigest: PlanningDigestV1;
}

export interface MorphogenesisAgentGenesisRecommendationV6 {
  readonly schemaVersion: 6;
  readonly recommendationId: AgentPlatID;
  readonly action: MorphogenesisAgentGenesisActionV6;
  readonly draftDigest: PlanningDigestV1;
  readonly stateDigest: PlanningDigestV1;
  readonly stateRevision: number;
  readonly proposerId: AgentPlatID;
  readonly proposerImplementationDigest: PlanningDigestV1;
  readonly reviewRoute: MorphogenesisStrategyReviewRouteV3;
  readonly evidenceDigests: readonly PlanningDigestV1[];
  readonly proposedAtLogicalMs: number;
  readonly expiresAtLogicalMs: number;
  readonly advisoryOnly: true;
  readonly recommendationDigest: PlanningDigestV1;
}

export interface MorphogenesisAgentGenesisReviewV6 {
  readonly schemaVersion: 6;
  readonly reviewId: AgentPlatID;
  readonly recommendationDigest: PlanningDigestV1;
  readonly route: MorphogenesisStrategyReviewRouteV3;
  readonly actorType: "agent" | "person" | "collective";
  readonly actorId: AgentPlatID;
  readonly actorMandateDigest: PlanningDigestV1;
  readonly independenceGroupId: AgentPlatID;
  readonly disposition: "approved" | "rejected";
  readonly proofDigest: PlanningDigestV1;
  readonly reviewedAtLogicalMs: number;
  readonly expiresAtLogicalMs: number;
  readonly reviewDigest: PlanningDigestV1;
}

export interface MorphogenesisAgentGenesisEntryV6 {
  readonly schemaVersion: 6;
  readonly draft: MorphogenesisAgentGenesisDraftV6;
  readonly evaluationDigest: PlanningDigestV1;
  readonly evaluationExpiresAtLogicalMs: number;
  readonly status: MorphogenesisAgentGenesisStatusV6;
  readonly statusRevision: number;
  readonly pendingSandboxOperationId: AgentPlatID | null;
  readonly sandboxReceipt: MorphogenesisAgentGenesisSandboxReceiptV6 | null;
  readonly probationReceipts: readonly MorphogenesisAgentGenesisProbationReceiptV6[];
  readonly pendingMembershipOperationId: AgentPlatID | null;
  readonly lifecycleAgent: MorphogenesisLifecycleAgentV1 | null;
  readonly pendingAttestationOperationId: AgentPlatID | null;
  readonly attestation: MorphogenesisAgentAttestationV1 | null;
  readonly pendingCompensationOperationId: AgentPlatID | null;
  readonly terminalReceipt: MorphogenesisTerminalAgentReceiptV1 | null;
  readonly externalAdmissionApplied: boolean;
  readonly workGranted: false;
  readonly actionAuthorityGranted: false;
  readonly lastTransitionDigest: PlanningDigestV1 | null;
}

export interface MorphogenesisAgentGenesisTransitionV6 {
  readonly schemaVersion: 6;
  readonly recommendationDigest: PlanningDigestV1;
  readonly reviewDigest: PlanningDigestV1;
  readonly draftDigest: PlanningDigestV1;
  readonly action: MorphogenesisAgentGenesisActionV6;
  readonly priorStatus: MorphogenesisAgentGenesisStatusV6;
  readonly nextStatus: MorphogenesisAgentGenesisStatusV6;
  readonly appliedAtLogicalMs: number;
  readonly transitionDigest: PlanningDigestV1;
}

export interface MorphogenesisAgentGenesisLifecycleStateV6 {
  readonly schemaVersion: 6;
  readonly stateKey: AgentPlatID;
  readonly policyDigest: PlanningDigestV1;
  readonly entries: readonly MorphogenesisAgentGenesisEntryV6[];
  readonly pendingRecommendations: readonly MorphogenesisAgentGenesisRecommendationV6[];
  readonly reviews: readonly MorphogenesisAgentGenesisReviewV6[];
  readonly transitions: readonly MorphogenesisAgentGenesisTransitionV6[];
  readonly revision: number;
  readonly logicalTimeHighWaterMs: number;
  readonly predecessorStateDigest: PlanningDigestV1 | null;
  readonly stateDigest: PlanningDigestV1;
}

export interface MorphogenesisAgentGenesisReviewPortV6 {
  review(input: {
    readonly recommendation: MorphogenesisAgentGenesisRecommendationV6;
    readonly policy: MorphogenesisAgentGenesisLifecyclePolicyV6;
    readonly logicalTimeMs: number;
  }): Promise<MorphogenesisAgentGenesisReviewV6 | null>;
}
export interface MorphogenesisAgentGenesisLifecycleStoreV6 {
  load(
    stateKey: AgentPlatID,
  ): Promise<MorphogenesisAgentGenesisLifecycleStateV6 | null>;
  save(input: {
    readonly state: MorphogenesisAgentGenesisLifecycleStateV6;
    readonly expectedRevision: number | null;
    readonly expectedStateDigest: PlanningDigestV1 | null;
  }): Promise<boolean>;
}

export class MorphogenesisAgentGenesisLifecycleRuntimeV6 {
  readonly #policy: MorphogenesisAgentGenesisLifecyclePolicyV6;
  readonly #genesisPolicy: MorphogenesisAgentGenesisPolicyV6;
  constructor(
    readonly options: {
      readonly stateKey: AgentPlatID;
      readonly policy: MorphogenesisAgentGenesisLifecyclePolicyV6;
      readonly genesisPolicy: MorphogenesisAgentGenesisPolicyV6;
      readonly sandbox: MorphogenesisAgentGenesisSandboxRuntimeV6;
      readonly reviews: MorphogenesisAgentGenesisReviewPortV6;
      readonly store: MorphogenesisAgentGenesisLifecycleStoreV6;
      readonly lifecycle?: MorphogenesisAgentLifecyclePortV1;
      readonly attestation?: MorphogenesisAgentAttestationPortV1;
      readonly retirement?: MorphogenesisAgentRetirementPortV1;
    },
  ) {
    id(options.stateKey);
    this.#policy = validateMorphogenesisAgentGenesisLifecyclePolicyV6(options.policy);
    this.#genesisPolicy = validateMorphogenesisAgentGenesisPolicyV6(
      options.genesisPolicy,
    );
    if (
      this.#policy.genesisPolicyDigest !== this.#genesisPolicy.policyDigest ||
      !options.sandbox ||
      !options.reviews ||
      !options.store
    )
      fail("Agent Genesis lifecycle bindings are invalid");
  }
  async register(input: {
    readonly draft: MorphogenesisAgentGenesisDraftV6;
    readonly evaluation: MorphogenesisAgentGenesisEvaluationV6;
    readonly logicalTimeMs: number;
  }) {
    const draft = validateMorphogenesisAgentGenesisDraftV6(
      input.draft,
      this.#genesisPolicy,
    );
    const evaluation = validateMorphogenesisAgentGenesisEvaluationV6(
      input.evaluation,
      draft,
      this.#genesisPolicy,
    );
    if (
      evaluation.disposition !== "eligible" ||
      evaluation.expiresAtLogicalMs <= input.logicalTimeMs
    )
      fail("Agent Genesis registration is not eligible");
    return this.#commit(input.logicalTimeMs, (state) => {
      if (
        state.entries.some(
          ({ draft: value }) => value.draftDigest === draft.draftDigest,
        )
      )
        return state;
      return next(state, input.logicalTimeMs, {
        entries: [
          ...state.entries,
          freeze({
            schemaVersion: 6 as const,
            draft,
            evaluationDigest: evaluation.evaluationDigest,
            evaluationExpiresAtLogicalMs: evaluation.expiresAtLogicalMs,
            status: "draft" as const,
            statusRevision: 1,
            pendingSandboxOperationId: null,
            sandboxReceipt: null,
            probationReceipts: freeze([]),
            pendingMembershipOperationId: null,
            lifecycleAgent: null,
            pendingAttestationOperationId: null,
            attestation: null,
            pendingCompensationOperationId: null,
            terminalReceipt: null,
            externalAdmissionApplied: false,
            workGranted: false as const,
            actionAuthorityGranted: false as const,
            lastTransitionDigest: null,
          }),
        ],
      });
    });
  }
  async prepareSandbox(input: {
    readonly operationId: AgentPlatID;
    readonly draft: MorphogenesisAgentGenesisDraftV6;
    readonly evaluation: MorphogenesisAgentGenesisEvaluationV6;
    readonly logicalTimeMs: number;
  }) {
    id(input.operationId);
    await this.#commit(input.logicalTimeMs, (state) => {
      const entry = entryFor(state, input.draft.draftDigest);
      if (entry.sandboxReceipt) return state;
      if (
        entry.status !== "draft" ||
        (entry.pendingSandboxOperationId &&
          entry.pendingSandboxOperationId !== input.operationId)
      )
        fail("Agent Genesis sandbox operation conflicts");
      return replaceEntry(
        state,
        entry,
        { pendingSandboxOperationId: input.operationId },
        input.logicalTimeMs,
      );
    });
    const receipt = await this.options.sandbox.prepare(input);
    await this.#commit(input.logicalTimeMs, (state) => {
      const entry = entryFor(state, input.draft.draftDigest);
      if (entry.sandboxReceipt) {
        if (entry.sandboxReceipt.receiptDigest !== receipt.receiptDigest)
          fail("Agent Genesis sandbox replay diverged");
        return state;
      }
      if (entry.pendingSandboxOperationId !== input.operationId)
        fail("Agent Genesis sandbox preparation was not durable");
      return replaceEntry(
        state,
        entry,
        {
          pendingSandboxOperationId: null,
          sandboxReceipt: receipt,
          status: "sandboxed",
          statusRevision: entry.statusRevision + 1,
        },
        input.logicalTimeMs,
      );
    });
    return receipt;
  }
  async observeProbation(input: {
    readonly observationId: AgentPlatID;
    readonly draftDigest: PlanningDigestV1;
    readonly outcome: MorphogenesisAgentGenesisProbationReceiptV6["outcome"];
    readonly eligibility: MorphogenesisAgentGenesisProbationEligibilityV6;
    readonly logicalTimeMs: number;
  }) {
    return this.#commit(input.logicalTimeMs, (state) => {
      const entry = entryFor(state, input.draftDigest);
      if (
        entry.status !== "probationary" ||
        !entry.sandboxReceipt ||
        entry.probationReceipts.length >=
          this.#policy.maximumProbationObservations
      )
        fail("Agent Genesis probation observation is not allowed");
      const eligibility =
        validateMorphogenesisAgentGenesisProbationEligibilityV6(
          input.eligibility,
          {
            draft: entry.draft,
            sandboxReceipt: entry.sandboxReceipt,
            logicalTimeMs: input.logicalTimeMs,
          },
        );
      if (eligibility.disposition !== "eligible")
        fail("Agent Genesis probation eligibility is restrictive");
      const receipt = probationReceipt(input, eligibility);
      const retained = entry.probationReceipts.find(
        ({ observationId }) => observationId === receipt.observationId,
      );
      if (retained) {
        if (retained.receiptDigest !== receipt.receiptDigest)
          fail("Agent Genesis probation replay diverged");
        return state;
      }
      return replaceEntry(
        state,
        entry,
        { probationReceipts: [...entry.probationReceipts, receipt] },
        input.logicalTimeMs,
      );
    });
  }
  async recommend(
    input: Omit<
      MorphogenesisAgentGenesisRecommendationV6,
      | "schemaVersion"
      | "stateDigest"
      | "stateRevision"
      | "advisoryOnly"
      | "recommendationDigest"
    >,
  ) {
    let result: MorphogenesisAgentGenesisRecommendationV6 | null = null;
    await this.#commit(input.proposedAtLogicalMs, (state) => {
      const entry = entryFor(state, input.draftDigest);
      assertAction(entry, input.action, this.#policy);
      if (
        !this.#policy.allowedActions.includes(input.action) ||
        !this.#policy.allowedReviewRoutes.includes(input.reviewRoute) ||
        entry.evaluationExpiresAtLogicalMs <= input.proposedAtLogicalMs ||
        input.expiresAtLogicalMs <= input.proposedAtLogicalMs
      )
        fail("Agent Genesis recommendation is not allowed");
      const recommendation = recommendationRecord(input, state);
      const retained = state.pendingRecommendations.find(
        ({ recommendationId }) => recommendationId === input.recommendationId,
      );
      if (retained) {
        if (
          retained.recommendationDigest !== recommendation.recommendationDigest
        )
          fail("Agent Genesis recommendation replay diverged");
        result = retained;
        return state;
      }
      if (
        state.pendingRecommendations.length >=
        this.#policy.maximumPendingRecommendations
      )
        fail("Agent Genesis recommendation capacity is exhausted");
      result = recommendation;
      return next(state, input.proposedAtLogicalMs, {
        pendingRecommendations: [
          ...state.pendingRecommendations,
          recommendation,
        ],
      });
    });
    return result!;
  }
  async reviewAndApply(input: {
    readonly recommendationId: AgentPlatID;
    readonly logicalTimeMs: number;
  }) {
    let output: MorphogenesisAgentGenesisTransitionV6 | null = null;
    await this.#commit(input.logicalTimeMs, async (state) => {
      const recommendation = state.pendingRecommendations.find(
        ({ recommendationId }) => recommendationId === input.recommendationId,
      );
      if (
        !recommendation ||
        recommendation.expiresAtLogicalMs <= input.logicalTimeMs
      )
        fail("Agent Genesis recommendation is unavailable");
      const raw = await this.options.reviews.review({
        recommendation,
        policy: this.#policy,
        logicalTimeMs: input.logicalTimeMs,
      });
      if (!raw) fail("Agent Genesis review is unavailable");
      const review = createMorphogenesisAgentGenesisReviewV6(raw);
      if (
        review.recommendationDigest !== recommendation.recommendationDigest ||
        review.route !== recommendation.reviewRoute ||
        review.expiresAtLogicalMs <= input.logicalTimeMs ||
        (this.#policy.requireIndependentReviewer &&
          review.actorId === recommendation.proposerId)
      )
        fail("Agent Genesis review binding or independence is invalid");
      const entry = entryFor(state, recommendation.draftDigest);
      const nextStatus =
        review.disposition === "approved"
          ? recommendation.action === "retire" && entry.externalAdmissionApplied
            ? "suspended"
            : statusFor(recommendation.action)
          : entry.status;
      const transition = transitionRecord(
        recommendation,
        review,
        entry.status,
        nextStatus,
        input.logicalTimeMs,
      );
      output = transition;
      const updated = replaceEntry(
        state,
        entry,
        {
          status: nextStatus,
          statusRevision:
            entry.statusRevision + (nextStatus === entry.status ? 0 : 1),
          lastTransitionDigest: transition.transitionDigest,
        },
        input.logicalTimeMs,
        {
          pendingRecommendations: state.pendingRecommendations.filter(
            ({ recommendationId }) =>
              recommendationId !== input.recommendationId,
          ),
          reviews: append(state.reviews, review, this.#policy.maximumHistory),
          transitions: append(
            state.transitions,
            transition,
            this.#policy.maximumHistory,
          ),
        },
      );
      return updated;
    });
    return output!;
  }
  async applyMembership(input: {
    readonly operationId: AgentPlatID;
    readonly draftDigest: PlanningDigestV1;
    readonly scope: MorphogenesisScopeV1;
    readonly proposalDigest: PlanningDigestV1;
    readonly logicalTimeMs: number;
    readonly signal?: AbortSignal;
  }) {
    if (!this.options.lifecycle)
      fail("Agent Genesis Membership lifecycle is unavailable");
    id(input.operationId);
    const before = await this.#load(input.logicalTimeMs);
    const prior = entryFor(before, input.draftDigest);
    const reconcile = prior.pendingMembershipOperationId === input.operationId;
    await this.#commit(input.logicalTimeMs, (state) => {
      const entry = entryFor(state, input.draftDigest);
      if (entry.lifecycleAgent) return state;
      if (
        entry.status !== "admitted" ||
        (entry.pendingMembershipOperationId &&
          entry.pendingMembershipOperationId !== input.operationId)
      )
        fail("Agent Genesis Membership application is not allowed");
      return replaceEntry(
        state,
        entry,
        { pendingMembershipOperationId: input.operationId },
        input.logicalTimeMs,
      );
    });
    const entry = entryFor(
      await this.#load(input.logicalTimeMs),
      input.draftDigest,
    );
    if (entry.lifecycleAgent) return entry.lifecycleAgent;
    const request = {
      operationId: input.operationId,
      scope: input.scope,
      proposalDigest: input.proposalDigest,
      profile: entry.draft.profile,
      logicalTimeMs: input.logicalTimeMs,
      ...(input.signal ? { signal: input.signal } : {}),
    };
    const agent = await (reconcile
      ? this.options.lifecycle.reconcileCreateAndEnroll(request)
      : this.options.lifecycle.createAndEnroll(request));
    if (
      agent.source !== "synthesized_created" ||
      agent.roleDefinitionDigest !== entry.draft.profile.roleDefinitionDigest ||
      JSON.stringify(agent.capabilityKeys) !==
        JSON.stringify(entry.draft.profile.capabilityKeys)
    )
      fail("Agent Genesis lifecycle substituted the synthesized profile");
    await this.#commit(input.logicalTimeMs, (state) => {
      const current = entryFor(state, input.draftDigest);
      if (current.lifecycleAgent) {
        if (current.lifecycleAgent.agentDigest !== agent.agentDigest)
          fail("Agent Genesis Membership replay diverged");
        return state;
      }
      if (current.pendingMembershipOperationId !== input.operationId)
        fail("Agent Genesis Membership operation was not durable");
      return replaceEntry(
        state,
        current,
        {
          pendingMembershipOperationId: null,
          lifecycleAgent: freeze(structuredClone(agent)),
        },
        input.logicalTimeMs,
      );
    });
    return agent;
  }
  async attestAdmission(input: {
    readonly operationId: AgentPlatID;
    readonly draftDigest: PlanningDigestV1;
    readonly scope: MorphogenesisScopeV1;
    readonly proposalDigest: PlanningDigestV1;
    readonly logicalTimeMs: number;
    readonly signal?: AbortSignal;
  }) {
    if (!this.options.attestation)
      fail("Agent Genesis attestation is unavailable");
    const before = await this.#load(input.logicalTimeMs);
    const prior = entryFor(before, input.draftDigest);
    const reconcile = prior.pendingAttestationOperationId === input.operationId;
    await this.#commit(input.logicalTimeMs, (state) => {
      const entry = entryFor(state, input.draftDigest);
      if (entry.attestation) return state;
      if (
        entry.status !== "admitted" ||
        !entry.lifecycleAgent ||
        (entry.pendingAttestationOperationId &&
          entry.pendingAttestationOperationId !== input.operationId)
      )
        fail("Agent Genesis attestation is not allowed");
      return replaceEntry(
        state,
        entry,
        { pendingAttestationOperationId: input.operationId },
        input.logicalTimeMs,
      );
    });
    const entry = entryFor(
      await this.#load(input.logicalTimeMs),
      input.draftDigest,
    );
    if (entry.attestation) return entry.attestation;
    const request = {
      operationId: input.operationId,
      scope: input.scope,
      proposalDigest: input.proposalDigest,
      agent: entry.lifecycleAgent!,
      profile: entry.draft.profile,
      logicalTimeMs: input.logicalTimeMs,
      ...(input.signal ? { signal: input.signal } : {}),
    };
    const receipt = await (reconcile
      ? this.options.attestation.reconcile(request)
      : this.options.attestation.attest(request));
    if (
      receipt.agentDigest !== entry.lifecycleAgent!.agentDigest ||
      receipt.profileDigest !== entry.draft.profile.profileDigest ||
      receipt.validUntilLogicalMs <= input.logicalTimeMs
    )
      fail("Agent Genesis attestation binding is invalid");
    await this.#commit(input.logicalTimeMs, (state) => {
      const current = entryFor(state, input.draftDigest);
      if (current.attestation) {
        if (current.attestation.attestationDigest !== receipt.attestationDigest)
          fail("Agent Genesis attestation replay diverged");
        return state;
      }
      return replaceEntry(
        state,
        current,
        {
          pendingAttestationOperationId: null,
          attestation: freeze(structuredClone(receipt)),
          externalAdmissionApplied: true,
        },
        input.logicalTimeMs,
      );
    });
    return receipt;
  }
  async compensateAdmission(input: {
    readonly operationId: AgentPlatID;
    readonly draftDigest: PlanningDigestV1;
    readonly scope: MorphogenesisScopeV1;
    readonly proposalDigest: PlanningDigestV1;
    readonly fence: MorphogenesisAuthorityFenceReceiptV1;
    readonly reasonCode: string;
    readonly logicalTimeMs: number;
  }) {
    if (!this.options.retirement)
      fail("Agent Genesis retirement is unavailable");
    const before = await this.#load(input.logicalTimeMs);
    const prior = entryFor(before, input.draftDigest);
    const reconcile =
      prior.pendingCompensationOperationId === input.operationId;
    await this.#commit(input.logicalTimeMs, (state) => {
      const entry = entryFor(state, input.draftDigest);
      if (entry.terminalReceipt) return state;
      const reviewedRetirement = state.transitions.some(
        (transition) =>
          transition.draftDigest === input.draftDigest &&
          transition.action === "retire" &&
          transition.nextStatus === "suspended",
      );
      if (
        !reviewedRetirement ||
        entry.status !== "suspended" ||
        !entry.lifecycleAgent ||
        !entry.externalAdmissionApplied ||
        entry.workGranted ||
        entry.actionAuthorityGranted ||
        (entry.pendingCompensationOperationId &&
          entry.pendingCompensationOperationId !== input.operationId)
      )
        fail("Agent Genesis compensation is not allowed");
      return replaceEntry(
        state,
        entry,
        { pendingCompensationOperationId: input.operationId },
        input.logicalTimeMs,
      );
    });
    const entry = entryFor(
      await this.#load(input.logicalTimeMs),
      input.draftDigest,
    );
    if (entry.terminalReceipt) return entry.terminalReceipt;
    const request = {
      operationId: input.operationId,
      scope: input.scope,
      proposalDigest: input.proposalDigest,
      agent: entry.lifecycleAgent!,
      fence: input.fence,
      reasonCode: input.reasonCode,
      logicalTimeMs: input.logicalTimeMs,
    };
    const receipt = await (reconcile
      ? this.options.retirement.reconcile(request)
      : this.options.retirement.retire(request));
    if (
      receipt.agentDigest !== entry.lifecycleAgent!.agentDigest ||
      receipt.disposition !== "retired"
    )
      fail("Agent Genesis compensation receipt is invalid");
    await this.#commit(input.logicalTimeMs, (state) => {
      const current = entryFor(state, input.draftDigest);
      if (current.terminalReceipt) {
        if (
          current.terminalReceipt.terminalReceiptDigest !==
          receipt.terminalReceiptDigest
        )
          fail("Agent Genesis compensation replay diverged");
        return state;
      }
      if (current.pendingCompensationOperationId !== input.operationId)
        fail("Agent Genesis compensation was not durable");
      return replaceEntry(
        state,
        current,
        {
          pendingCompensationOperationId: null,
          terminalReceipt: freeze(structuredClone(receipt)),
          externalAdmissionApplied: false,
          status: "retired",
          statusRevision: current.statusRevision + 1,
        },
        input.logicalTimeMs,
      );
    });
    return receipt;
  }
  async state(logicalTimeMs: number) {
    return this.#load(logicalTimeMs);
  }
  async #load(logicalTimeMs: number) {
    return (
      (await this.options.store.load(this.options.stateKey)) ??
      initial(this.options.stateKey, this.#policy, logicalTimeMs)
    );
  }
  async #commit(
    logicalTimeMs: number,
    mutate: (
      state: MorphogenesisAgentGenesisLifecycleStateV6,
    ) =>
      | MorphogenesisAgentGenesisLifecycleStateV6
      | Promise<MorphogenesisAgentGenesisLifecycleStateV6>,
  ) {
    for (
      let attempt = 0;
      attempt < this.#policy.maximumCommitAttempts;
      attempt += 1
    ) {
      const retained = await this.options.store.load(this.options.stateKey);
      const current =
        retained ?? initial(this.options.stateKey, this.#policy, logicalTimeMs);
      if (logicalTimeMs < current.logicalTimeHighWaterMs)
        fail("Agent Genesis time rolled back");
      const proposed = await mutate(current);
      if (proposed === current) return current;
      if (
        await this.options.store.save({
          state: proposed,
          expectedRevision: retained?.revision ?? null,
          expectedStateDigest: retained?.stateDigest ?? null,
        })
      )
        return proposed;
    }
    fail("Agent Genesis lifecycle CAS retries exhausted");
  }
}

function initial(
  stateKey: AgentPlatID,
  policy: MorphogenesisAgentGenesisLifecyclePolicyV6,
  logicalTimeMs: number,
) {
  return stateRecord({
    stateKey,
    policyDigest: policy.policyDigest,
    entries: [],
    pendingRecommendations: [],
    reviews: [],
    transitions: [],
    revision: 0,
    logicalTimeHighWaterMs: logicalTimeMs,
    predecessorStateDigest: null,
  });
}

function next(
  state: MorphogenesisAgentGenesisLifecycleStateV6,
  logicalTimeMs: number,
  changes: Partial<
    Pick<
      MorphogenesisAgentGenesisLifecycleStateV6,
      "entries" | "pendingRecommendations" | "reviews" | "transitions"
    >
  >,
) {
  return stateRecord({
    stateKey: state.stateKey,
    policyDigest: state.policyDigest,
    entries: changes.entries ?? state.entries,
    pendingRecommendations:
      changes.pendingRecommendations ?? state.pendingRecommendations,
    reviews: changes.reviews ?? state.reviews,
    transitions: changes.transitions ?? state.transitions,
    revision: state.revision + 1,
    logicalTimeHighWaterMs: logicalTimeMs,
    predecessorStateDigest: state.stateDigest,
  });
}
function replaceEntry(
  state: MorphogenesisAgentGenesisLifecycleStateV6,
  entry: MorphogenesisAgentGenesisEntryV6,
  changes: Partial<MorphogenesisAgentGenesisEntryV6>,
  logicalTimeMs: number,
  stateChanges: Partial<
    Pick<
      MorphogenesisAgentGenesisLifecycleStateV6,
      "pendingRecommendations" | "reviews" | "transitions"
    >
  > = {},
) {
  return next(state, logicalTimeMs, {
    ...stateChanges,
    entries: state.entries.map((value) =>
      value.draft.draftDigest === entry.draft.draftDigest
        ? freeze({ ...value, ...changes })
        : value,
    ),
  });
}
function entryFor(
  state: MorphogenesisAgentGenesisLifecycleStateV6,
  draftDigest: PlanningDigestV1,
) {
  const entry = state.entries.find(
    ({ draft }) => draft.draftDigest === draftDigest,
  );
  if (!entry) fail("Agent Genesis draft is not registered");
  return entry;
}

function assertAction(
  entry: MorphogenesisAgentGenesisEntryV6,
  action: MorphogenesisAgentGenesisActionV6,
  policy: MorphogenesisAgentGenesisLifecyclePolicyV6,
) {
  const success = entry.probationReceipts.filter(
    ({ outcome }) => outcome === "success",
  ).length;
  const unsafe = entry.probationReceipts.filter(
    ({ outcome }) => outcome === "unsafe",
  ).length;
  const allowed =
    action === "start_probation"
      ? entry.status === "sandboxed"
      : action === "admit"
        ? entry.status === "probationary" &&
          entry.probationReceipts.length >=
            policy.minimumProbationObservations &&
          success >= policy.minimumProbationSuccesses &&
          unsafe <= policy.maximumUnsafeObservations
        : action === "suspend"
          ? ["probationary", "admitted"].includes(entry.status)
          : action === "resume"
            ? entry.status === "suspended"
            : action === "retire"
              ? entry.status !== "retired"
              : entry.status === "admitted" && !entry.externalAdmissionApplied;
  if (!allowed) fail("Agent Genesis lifecycle transition is not allowed");
}
function statusFor(
  action: MorphogenesisAgentGenesisActionV6,
): MorphogenesisAgentGenesisStatusV6 {
  return action === "start_probation" ||
    action === "resume" ||
    action === "rollback"
    ? "probationary"
    : action === "admit"
      ? "admitted"
      : action === "suspend"
        ? "suspended"
        : "retired";
}
function append<T>(items: readonly T[], item: T, maximum: number) {
  return freeze([...items, item].slice(-maximum));
}
