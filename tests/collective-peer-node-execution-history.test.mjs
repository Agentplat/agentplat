import assert from "node:assert/strict";
import test from "node:test";

import {
  createPlanningReducerCommandV1,
  createPlanningReducerStateV1,
  digestPlanningJsonV1,
  reducePlanningCommandV1,
} from "@agentplat/collective-planning";
import {
  createPlanningLocalWorkProjectionV1,
  createReducerPlanningMeshAdmissionPortV1,
} from "@agentplat/collective-planning/mesh";
import { CollectivePeerNodeRuntimeV1 } from "@agentplat/collective-runtime/node";
import { meshAuthorityScopeKeyV1 } from "@agentplat/mesh/continuity";
import { computeMeshDurableValueDigest } from "@agentplat/mesh/durability";
import {
  createCollectiveClosedLoopReferenceScenarioV1,
  runAdaptiveCollectiveClosedLoopV1,
} from "@agentplat/mesh-sim";

function applyPlanning(state, command) {
  const result = reducePlanningCommandV1(
    state,
    createPlanningReducerCommandV1({
      schemaVersion: 1,
      expectedStateDigest: null,
      ...command,
    }),
  );
  assert.equal(result.status, "applied", result.error?.message);
  return result.state;
}

async function assignedNodeFixture() {
  const { definition, runtime, ...scenario } =
    await createCollectiveClosedLoopReferenceScenarioV1({
      runner: "adaptive_collective",
      peerCount: 4,
    });
  const { preEffect } = await runAdaptiveCollectiveClosedLoopV1({
    definition,
    runtime,
    ...scenario,
  });
  const { execution, winnerPeerId: peerId } = preEffect;
  const owner = preEffect.planningStates[execution.ownerPeerId];
  const { missionIntent, selectionPolicy, admittedSubjects } = owner;
  const ownerDiscovery = preEffect.meshStates[execution.ownerPeerId].discovery;
  const mesh = preEffect.meshStates[peerId];
  const award = mesh.allocation.receivedAwards[execution.awardId];
  const offer = mesh.allocation.receivedOffers[award.offerId];
  const workOffer = offer.envelope.payload;
  const proposal = owner.planView.proposals[0];

  let offered = createPlanningReducerStateV1({
    schemaVersion: 1,
    peerId: owner.peerId,
    peerInstanceId: owner.peerInstanceId,
    missionIntent,
    selectionPolicy,
    admittedSubjects,
    logicalTimeMs: 1,
  });
  for (const observation of owner.observations) {
    offered = applyPlanning(offered, {
      kind: "observation.record",
      observation,
    });
  }
  offered = applyPlanning(offered, { kind: "proposal.record", proposal });
  offered = applyPlanning(offered, {
    kind: "slot.evaluate",
    semanticSlotKey: proposal.semanticSlotKey,
    candidateProposalDigests: [proposal.proposalDigest],
    decidedAtLogicalMs: 1,
  });
  const active = offered.planView.fragments.at(-1);
  offered = applyPlanning(offered, {
    kind: "fragment.project-to-work",
    fragmentId: active.fragmentId,
    previousFragmentDigest: active.fragmentDigest,
    workTarget: {
      schemaVersion: 1,
      meshId: missionIntent.objective.meshId,
      objectiveId: execution.objectiveId,
      workItemId: execution.workItemId,
      workItemRevision: execution.workItemRevision,
    },
    transitionedAtLogicalMs: 1,
  });
  const sourceFragment = offered.planView.fragments.at(-1);
  const projection = createPlanningLocalWorkProjectionV1({
    missionIntent,
    sourcePlanView: offered.planView,
    fragment: sourceFragment,
  });
  assert.equal(
    workOffer.inputReference,
    projection.repositoryRecord.contentReference,
  );
  let planning = preEffect.planningStates[peerId];
  for (const observation of owner.observations) {
    planning = applyPlanning(planning, {
      kind: "observation.record",
      observation,
    });
  }
  const admitted = createReducerPlanningMeshAdmissionPortV1().evaluate(
    planning,
    {
      proposal,
      sourceDecision: projection.repositoryRecord.decision,
      sourceFragment,
      sourcePlanView: offered.planView,
      extension: projection.extension,
      workOffer,
      workItemId: execution.workItemId,
      workItemRevision: execution.workItemRevision,
      receivedAtLogicalMs: offer.receivedAt,
    },
  );
  assert.equal(admitted.accepted, true, admitted.code);

  // The simulation retains this peer's verified advertisements at the owner.
  // Include the same projections in the node's local discovery snapshot.
  const localCapabilities = Object.entries(ownerDiscovery.capabilities).filter(
    ([, capability]) => capability.ownerPeerId === peerId,
  );
  const discovery = {
    ...mesh.discovery,
    peerCards: {
      ...mesh.discovery.peerCards,
      [peerId]: ownerDiscovery.peerCards[peerId],
    },
    capabilities: {
      ...mesh.discovery.capabilities,
      ...Object.fromEntries(localCapabilities),
    },
  };
  return {
    execution,
    offer,
    runtime,
    mandate: definition.mandate,
    record: projection.repositoryRecord,
    initialState: { mesh: { ...mesh, discovery }, planning: admitted.state },
    scope: {
      tenantId: missionIntent.tenantId,
      meshId: missionIntent.objective.meshId,
      peerId,
      instanceId: mesh.coordination.identity.instanceId,
      policyDomainId: missionIntent.policyDomainId,
      missionIntentId: missionIntent.missionIntentId,
    },
  };
}

function nodeHarness(fixture) {
  const { initialState, scope, execution, offer, record, runtime, mandate } =
    fixture;
  const {
    ownerPeerId,
    workItemId,
    acceptanceId,
    assignmentEpoch,
    assignmentAuthorityId,
    fencingToken,
  } = execution;
  const logicalTimeMs = initialState.mesh.coordination.lastLogicalTime + 1;
  const wallTime = new Date(
    Date.parse(execution.leaseExpiresAt) - 60_000,
  ).toISOString();
  const controlBinding = {
    controlId: "control",
    controlVersion: 1,
    implementationId: "test-control",
  };
  const operations = [];
  const transitions = [];
  const controls = {
    logicalTimeMs,
    expireBeforeAction: false,
    invalidConfirmation: false,
    invalidAction: false,
  };
  let durable;
  let lastAction;
  const unused = () => assert.fail("unexpected port call");
  const repository = {
    receive: unused,
    async loadSnapshot() {
      return structuredClone(durable);
    },
    async commitLocalTransition(transition) {
      assert.equal(transition.expectedSnapshotRevision, durable?.revision ?? 0);
      transitions.push(structuredClone(transition));
      durable = {
        scope: transition.scope,
        revision: transition.expectedSnapshotRevision + 1,
        state: transition.nextState,
        stateDigest: await computeMeshDurableValueDigest(transition.nextState),
        snapshotFormat: transition.nextStateDescriptor.format,
        snapshotSchemaVersion: transition.nextStateDescriptor.schemaVersion,
        committedAt: wallTime,
      };
      return {
        committed: true,
        snapshot: structuredClone(durable),
        journal: [],
        outbox: [],
      };
    },
  };
  const config = {
    scope,
    initialState,
    repository,
    inbound: { process: unused },
    deliverOutbox: unused,
    fragments: {
      get(reference) {
        operations.push(["fragment", reference]);
        return reference === record.contentReference ? record : null;
      },
      put: unused,
    },
    peerRuntime: {
      plan: unused,
      async execute({ agent, assignment, stepId }) {
        operations.push([
          "execute",
          agent.agentId,
          assignment.workContract.workContractDigest,
        ]);
        if (controls.expireBeforeAction)
          controls.logicalTimeMs = execution.leaseExpiresAtLogical;
        return {
          status: "released",
          session: { sessionId: "test-session", revision: 1, controlBinding },
          step: {
            stepSequence: 1,
            result: {
              schemaVersion: 1,
              sessionId: "test-session",
              stepId,
              stepSequence: 1,
              status: "completed",
              outputs: [],
              checkpoint: null,
              reasonCode: null,
              metadata: {},
              actionProposals: [
                {
                  schemaVersion: 1,
                  actionId: "test-action",
                  actionClass: "test.effect",
                  input: {},
                  riskClass: "low",
                  metadata: {},
                },
              ],
            },
          },
        };
      },
    },
    agents: ["test-agent-b", "test-agent-a"].map((agentId) => ({
      binding: {
        agentId,
        peerId: scope.peerId,
        peerInstanceId: scope.instanceId,
        adapterId: "test-adapter",
        adapterVersion: 1,
      },
      capabilityKeys: offer.envelope.payload.requiredCapabilityKeys,
    })),
    expectedControlBinding: controlBinding,
    authority: {
      mandate,
      trustPolicyId: "test-trust-policy",
      inferencePolicyId: "test-inference-policy",
      maximumActionBudgetUnits:
        mandate.statement.budget.maximumActionBudgetUnits,
    },
    continuity: {
      ownerTransferMode: "stop_and_replan",
      resolveScope: unused,
      async resolve({ logicalTimeMs }) {
        operations.push(["continuity", logicalTimeMs]);
        return {
          schemaVersion: 1,
          scopeKey: meshAuthorityScopeKeyV1({
            schemaVersion: 1,
            kind: "work_owner",
            tenantId: scope.tenantId,
            meshId: scope.meshId,
            objectiveId: execution.objectiveId,
            workItemId,
          }),
          generation: 1,
          headDigest: await computeMeshDurableValueDigest({
            authority: "owner",
          }),
          fencingToken: "test-owner-fence",
          holder: {
            peerId: ownerPeerId,
            instanceId: offer.envelope.sender.instanceId,
            keyId: offer.envelope.proof.keyId,
          },
        };
      },
      async check() {
        return { current: true };
      },
    },
    assignmentConfirmation: {
      async confirm({
        eligibleWitnessPeerIds,
        recoveryWitnessThreshold,
        logicalTimeMs,
      }) {
        operations.push(["confirm", logicalTimeMs]);
        return {
          schemaVersion: 1,
          confirmationId: "test-confirmation",
          ownerPeerId,
          acceptanceId,
          assignmentAuthorityId,
          assignmentEpoch,
          fencingToken: controls.invalidConfirmation
            ? "test-stale-fence"
            : fencingToken,
          leaseRenewalId: null,
          confirmedLeaseExpiresAt: execution.leaseExpiresAt,
          confirmedWitnessPeerIds: eligibleWitnessPeerIds.slice(
            0,
            recoveryWitnessThreshold,
          ),
          confirmedAtLogicalMs: logicalTimeMs,
        };
      },
    },
    recoveryElection: { select: unused },
    actions: {
      async execute({
        effectId,
        proposal,
        workContract,
        roleBinding,
        continuityBinding,
        assignmentConfirmation,
      }) {
        operations.push([
          "action",
          effectId,
          workContract.assignment.fencingToken,
        ]);
        const resolution = {
          effectId,
          actionId: proposal.actionId,
          actionDigest: await computeMeshDurableValueDigest(
            controls.invalidAction ? null : proposal,
          ),
          status: "dispatched",
          outcomeId: "test-action-outcome",
          reasonCode: null,
        };
        lastAction = {
          resolution,
          workContract,
          roleBinding,
          continuityBinding,
          assignmentConfirmation,
        };
        return resolution;
      },
    },
    signing: {
      signer: runtime.signer,
      privateKey: runtime.privateKeys[scope.peerId],
      keyId: `key:${scope.peerId}`,
      algorithm: "Ed25519",
      wireVersion: 0,
    },
    clock: {
      now: () => ({ wallTime, logicalTimeMs: controls.logicalTimeMs }),
    },
    workerId: "test-worker",
  };
  return {
    config,
    operations,
    transitions,
    controls,
    async installRelease(stepId, assignmentFencingToken) {
      const {
        resolution,
        workContract,
        roleBinding,
        continuityBinding,
        assignmentConfirmation,
      } = lastAction;
      const body = {
        schemaVersion: 1,
        releaseId: "test-retained-release",
        workItemId,
        workContractId: workContract.workContractId,
        workContractDigest: workContract.workContractDigest,
        roleBindingDigest: roleBinding.roleBindingDigest,
        executionRoleBindingDigest: digestPlanningJsonV1(
          "planning-reducer-command-identity",
          { stepId },
        ),
        assignmentAuthorityId,
        assignmentEpoch,
        assignmentFencingToken,
        continuityBinding,
        assignmentConfirmation: {
          ...assignmentConfirmation,
          fencingToken: assignmentFencingToken,
        },
        sessionId: "test-session",
        sessionRevision: 1,
        stepId,
        stepSequence: 1,
        stepRecordDigest: await computeMeshDurableValueDigest({ stepId }),
        checkpointId: null,
        checkpointDigest: null,
        actions: [resolution],
        resultId: "test-retained-result",
        resultDigest: await computeMeshDurableValueDigest({
          result: "retained",
        }),
        outboxEffectIds: ["test-retained-outbox-effect"],
        committedAtLogicalMs: logicalTimeMs,
      };
      const release = {
        ...body,
        releaseDigest: digestPlanningJsonV1(
          "planning-reducer-command-identity",
          body,
        ),
      };
      durable.state = { ...durable.state, releases: [release] };
      durable.revision = 2;
      durable.stateDigest = await computeMeshDurableValueDigest(durable.state);
      return release;
    },
    tamperStoredResult() {
      durable.state.releases[0].resultDigest =
        durable.state.releases[0].stepRecordDigest;
    },
    input: {
      workItemId,
      stepId: "test-step",
      logicalTimeMs,
      observations: [],
      input: null,
      requestedOutputModalities: [],
    },
  };
}

async function runHistory(fixture, Runtime = CollectivePeerNodeRuntimeV1) {
  const harness = nodeHarness(fixture);
  const { config, operations, transitions, input, controls } = harness;
  const runtime = new Runtime(config);
  const first = await runtime.restore();
  const restarted = new Runtime(config);
  assert.deepEqual(await restarted.restore(), first);

  await assert.rejects(
    restarted.execute({ ...input, logicalTimeMs: 0 }),
    /execution logical time is behind the durable node state/,
  );
  assert.deepEqual(operations, []);
  controls.invalidConfirmation = true;
  const unconfirmed = await restarted.execute(input);
  assert.deepEqual(unconfirmed, {
    status: "withheld",
    reasonCode: "assignment_not_confirmed",
    durableRevision: first.durableRevision,
  });
  assert.deepEqual(
    operations.map(([operation]) => operation),
    ["fragment", "continuity", "confirm"],
  );
  assert.deepEqual(await restarted.restore(), first);
  controls.invalidConfirmation = false;
  controls.expireBeforeAction = true;
  const expired = await restarted.execute(input);
  assert.deepEqual(expired, {
    status: "withheld",
    reasonCode: "assignment_changed_before_action",
    durableRevision: first.durableRevision,
  });
  assert.deepEqual(
    operations.slice(3).map(([operation]) => operation),
    ["fragment", "continuity", "confirm", "execute"],
  );
  assert.deepEqual(await restarted.restore(), first);

  controls.expireBeforeAction = false;
  controls.logicalTimeMs = input.logicalTimeMs;
  controls.invalidAction = true;
  const invalidAction = await restarted.execute(input);
  assert.deepEqual(invalidAction, {
    status: "withheld",
    reasonCode: "action_gateway_unavailable",
    durableRevision: first.durableRevision,
  });
  assert.deepEqual(await restarted.restore(), first);

  controls.invalidAction = false;
  const publicationFailure = {
    code: "STATE_CONFLICT",
    message:
      "peer-local planning transition was rejected: role_binding_invalid",
  };
  await assert.rejects(restarted.execute(input), publicationFailure);
  assert.deepEqual(await restarted.restore(), first);
  assert.deepEqual(
    transitions.map(({ outbox }) => outbox),
    [[]],
  );
  const dispatches = operations.filter(([operation]) => operation === "action");
  assert.equal(dispatches.length, 2);
  assert.deepEqual(dispatches[0], dispatches[1]);
  assert.equal(dispatches[1][2], fixture.execution.fencingToken);

  // Restore an existing release with the same step identity under two fences.
  // The failed publication above leaves the stored state and outbox intact.
  const operationCount = operations.length;
  const replay = new Runtime(config);
  const stale = await harness.installRelease(input.stepId, "test-stale-fence");
  const staleSnapshot = await replay.restore();
  assert.deepEqual(staleSnapshot.state.releases, [stale]);
  await assert.rejects(
    replay.execute({ ...input, logicalTimeMs: 0 }),
    /execution logical time is behind the durable node state/,
  );
  const release = await harness.installRelease(
    input.stepId,
    fixture.execution.fencingToken,
  );
  const final = await replay.restore();
  const replayed = await replay.execute({ ...input, logicalTimeMs: 0 });
  assert.deepEqual(replayed, {
    status: "committed",
    release,
    durableRevision: final.durableRevision,
  });
  assert.deepEqual(final.state.releases, [release]);
  assert.equal(operations.length, operationCount);
  assert.equal(transitions.length, 1);
  harness.tamperStoredResult();
  await assert.rejects(replay.restore(), /release digest is invalid/);
  return {
    first,
    unconfirmed,
    expired,
    invalidAction,
    publicationFailure,
    staleSnapshot,
    final,
    replayed,
    transitions,
    operations,
  };
}

test("execution history preserves authority, action identity, and release replay after restore", async () => {
  const fixture = await assignedNodeFixture();
  const first = await runHistory(fixture);
  assert.deepEqual(await runHistory(fixture), first);
});
