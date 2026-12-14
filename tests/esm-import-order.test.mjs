import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

async function checkRooms(assert, publicApi, governance, continuity) {
  assert.equal(
    publicApi.AgentGovernanceServiceV1,
    governance.AgentGovernanceServiceV1,
  );
  assert.equal(
    publicApi.AgentContinuityServiceV1,
    continuity.AgentContinuityServiceV1,
  );
  assert.equal(publicApi.governanceDigestV1, governance.governanceDigestV1);
  assert.equal(
    publicApi.validateAgentOriginV1,
    continuity.validateAgentOriginV1,
  );

  const origin = {
    kind: "delegation",
    continuityId: "sample",
    parentAgentId: "parent",
  };
  publicApi.validateAgentOriginV1(origin);
  assert.throws(
    () => publicApi.validateAgentOriginV1({ ...origin, continuityId: "" }),
    { code: "VALIDATION_ERROR" },
  );
  assert.equal(
    await publicApi.governanceDigestV1(origin),
    "sha256:1b4bb4c3256bd6269a8261cb7278a7a0f7213ab6b85f4a7f4f968bfdc5fb12d0",
  );
}

async function checkTrust(assert, publicApi, state, lifecycle) {
  for (const name of [
    "EVIDENCE_TRUST_LIMITS_V1",
    "validateEvidenceTrustStateV1",
  ])
    assert.equal(publicApi[name], state[name]);
  for (const name of [
    "reduceEvidenceTrustStateV1",
    "projectEvidenceLifecycleV1",
    "validateEvidenceRecordStateV1",
    "resolveEvidenceCausalAuthorityVerifierV1",
  ])
    assert.equal(publicApi[name], lifecycle[name]);

  const initial = publicApi.createEvidenceTrustStateV1({ stateId: "sample" });
  const tick = {
    schemaVersion: 1,
    kind: "advance_logical_time",
    logicalTimeMs: 1,
  };
  const next = publicApi.reduceEvidenceTrustStateV1(initial, tick).state;
  assert.deepEqual(publicApi.validateEvidenceTrustStateV1(next), next);
  assert.equal(next.logicalTimeHighWaterMs, 1);
  assert.equal(
    next.traceDigest,
    "dd966a0e2a696fc3260d52a6631f69413b6bc8a38bd5acd922180f47b7b324c3",
  );
  assert.equal(next.encodedBytes, 1607);

  const invalid = {
    ...initial,
    fusionDecisions: null,
    dependencyBindings: null,
  };
  assert.throws(
    () => publicApi.reduceEvidenceTrustStateV1(invalid, null, null),
    /fusion decisions are invalid/,
  );
  assert.throws(
    () => publicApi.reduceEvidenceTrustStateV1(initial, null, null),
    /reducer input is invalid/,
  );
}

async function checkMeshSim(assert, publicApi, kernel, scenario) {
  const {
    MESH_SIMULATION_FAULT_LIMITS: limits,
    replayMeshReducerScenario,
    runMeshReducerScenario,
  } = publicApi;
  assert.equal(limits, kernel.MESH_SIMULATION_FAULT_LIMITS);
  assert.ok(Object.isFrozen(limits));
  assert.equal(runMeshReducerScenario, scenario.runMeshReducerScenario);
  assert.equal(replayMeshReducerScenario, scenario.replayMeshReducerScenario);

  const config = {
    schemaVersion: 1,
    scenarioId: "sample",
    seed: 1,
    prngVersion: "xorshift32-v1",
    peers: [{ peerId: "peer", state: { count: 0 } }],
    links: [],
    events: [
      {
        eventId: "increment",
        targetPeerId: "peer",
        logicalTime: 1,
        priority: 0,
        action: { amount: 1 },
      },
    ],
    faultPlan: { schemaVersion: 1, faults: [] },
    limits: {
      maximumEvents: 2,
      maximumLogicalTime: 2,
      maximumQueuedEvents: 2,
      maximumStateBytes: 256,
    },
  };
  const runtime = {
    driverId: "counter-v1",
    projectionId: "counter-v1",
    reduce: ({ state, action }) => ({
      accepted: true,
      state: { count: state.count + action.amount },
    }),
    project: ({ count }) => count,
  };
  const trace = await runMeshReducerScenario(config, runtime);
  assert.equal(trace.projections.peer, 1);
  assert.ok((await replayMeshReducerScenario(config, runtime, trace)).matches);
  assert.equal(
    trace.configurationDigest,
    "77f317b3c9361e7179172e1e9f1c2a94cf7db20f8b2e53ddca2fdedf63dff0cc",
  );
  assert.equal(
    trace.chainDigest,
    "6b2f93d25184431ff7bb904667442f46bd4401d3da2789099bd938ef25a8250b",
  );
  await assert.rejects(
    () =>
      runMeshReducerScenario(
        {
          ...config,
          faultPlan: {
            schemaVersion: 1,
            faults: Array(limits.maximumFaults + 1).fill(null),
          },
        },
        runtime,
      ),
    /Invalid Mesh reducer scenario collections/,
  );
}

const cases = [
  ["rooms", "agent-governance", "agent-continuity", checkRooms],
  ["trust", "state", "lifecycle", checkTrust],
  ["mesh-sim", "index", "reducer-scenario", checkMeshSim],
];

for (const [name, first, second, check] of cases) {
  const moduleUrl = (module) =>
    new URL(`../packages/${name}/dist/${module}.js`, import.meta.url).href;
  const firstUrl = JSON.stringify(moduleUrl(first));
  const secondUrl = JSON.stringify(moduleUrl(second));
  for (const order of [
    [firstUrl, secondUrl],
    [secondUrl, firstUrl],
  ]) {
    test(`${name} ESM loads ${order[0] === firstUrl ? first : second} first`, () => {
      const script = `
        import assert from "node:assert/strict";
        await import(${order[0]});
        await import(${order[1]});
        await (${check.toString()})(
          assert,
          await import("@agentplat/${name}"),
          await import(${firstUrl}),
          await import(${secondUrl}),
        );
      `;
      const result = spawnSync(
        process.execPath,
        ["--input-type=module", "--eval", script],
        {
          cwd: new URL("../", import.meta.url),
          encoding: "utf8",
          timeout: 15_000,
        },
      );
      if (result.error) throw result.error;
      assert.equal(result.status, 0, result.stderr);
    });
  }
}
