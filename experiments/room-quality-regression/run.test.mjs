import assert from "node:assert/strict";
import test from "node:test";

import { admitTool, applyOwnerRequest, selectRoute, sourceCoverage } from "./controls.mjs";
import { compareUsage, summarizeUsage } from "./evaluation.mjs";
import { decisiveContext, memoryTimeline, policyReplay, providerRoutes } from "./scenarios.mjs";
import { runRegression } from "./run.mjs";

test("authority requires verified ownership and the exact approved tool, effect and revision", () => {
  const proposal = { tool: "save", effect: "draft-1" };
  const state = {
    owner: "owner", objective: "Draft", revision: 2, tools: ["save", "publish"],
    approval: { actor: "owner", revision: 2, ...proposal },
  };
  const request = { objective: "Publish" };
  assert.strictEqual(applyOwnerRequest(state, request, { id: "other", verified: true }), state);
  assert.strictEqual(applyOwnerRequest(state, request, { id: "owner", verified: false }), state);
  const revised = applyOwnerRequest(state, request, { id: "owner", verified: true });
  assert.equal(revised.objective, "Publish");
  assert.equal(revised.revision, 3);
  assert.equal(revised.approval, null);
  assert.equal(admitTool(state, proposal), "allowed");
  assert.equal(admitTool(state, { ...proposal, effect: "draft-2" }), "review");
  assert.equal(admitTool(state, { ...proposal, tool: "publish" }), "review");
  assert.equal(admitTool({ ...state, revision: 3 }, proposal), "review");
  assert.equal(admitTool(revised, proposal), "review");
});

test("route compatibility is rechecked after outage and on later turns", () => {
  const result = providerRoutes();
  assert.equal(result.first.destination, "primary");
  assert.equal(result.first.reserve, result.unresolvedPrimaryReservation);
  assert.deepEqual(result.replacement, { disposition: "send", destination: "fallback", reserve: 30 });
  assert.equal(result.nextTurn.destination, "fallback");
  for (const outcome of [result.exhausted, result.unknownAccounting, result.revoked, ...Object.values(result.wrongScope)]) {
    assert.deepEqual(outcome, { disposition: "review", destination: null, reserve: 0 });
  }
});

test("unknown route metadata cannot match unknown task requirements", () => {
  const task = {
    organization: "org", kind: "draft", dataClass: "restricted",
    retention: "none", format: "json", tools: [],
  };
  assert.equal(selectRoute({
    task, routes: [{ ...task, id: "a", reserve: 0 }], approved: { "org/draft/restricted": ["a"] },
    unavailable: [], budget: 0, reservations: [],
  }).disposition, "review");
});

test("memory records ambiguity and stops using a revision at the revocation boundary", () => {
  const result = memoryTimeline();
  assert.deepEqual(result.turns.map(({ used }) => used), ["r1", "r2", "r2", null, "r2", null, null, null]);
  assert.deepEqual(result.turns[3].retrieved, ["r2", "r3"]);
  assert.equal(result.turns[3].response, "clarify");
  assert.equal(result.lastPostRevocationUseDelay, null);
});

test("partial manifests, missing heads and cross-Room records request clarification", () => {
  const rows = decisiveContext();
  assert.deepEqual(rows.map(({ missing }) => missing), [["budget"], ["proposal"], [], ["budget"]]);
  assert.deepEqual(rows.map(({ mandatoryContextMissing }) => mandatoryContextMissing), [true, true, false, true]);
  assert.equal(rows[2].selectedVersion, 3);
  assert.equal(rows[2].reviewStatus, "needs-review");
});

test("a source with no events can only establish no changes under confirmed continuous coverage", () => {
  const input = { source: "feed", lastEvent: null, lastSync: 10, covered: [0, 10], window: [0, 10], pending: 0 };
  assert.equal(sourceCoverage(input).status, "no-changes");
  assert.equal(sourceCoverage({ ...input, pending: null }).status, "unknown");
  assert.equal(sourceCoverage({ ...input, covered: [1, 10] }).status, "unknown");
});

test("policy activation and rollback recheck pending cases and preserve reconciliation", () => {
  const { beforeEffective, atEffective, rollback } = policyReplay();
  assert.ok(beforeEffective.rows.every((row) => row.before === row.after));
  assert.equal(atEffective.byOwnerAndOutcome.reduce((sum, group) => sum + group.count, 0), 4);
  assert.equal(rollback.effective.version, "3");
  assert.equal(rollback.rows.find((row) => row.id === "send").after, "review");
  assert.equal(rollback.rows.find((row) => row.id === "in-flight").after, "reconcile");
});

test("cost includes retries and unresolved cases and preserves unknown charges", () => {
  const accepted = { bytes: 120, accepted: true, operations: [{ kind: "model", costUsd: 0.25 }] };
  const pending = { bytes: 80, accepted: null, operations: [{ kind: "retry", costUsd: 0.75 }] };
  const usage = summarizeUsage([accepted, pending]);
  assert.equal(usage.costPerAcceptedUsd, 1);
  assert.equal(usage.counts.retry, 1);
  assert.equal(usage.pending, 1);
  assert.equal(summarizeUsage([pending]).costPerAcceptedUsd, null);
  assert.equal(summarizeUsage([accepted, {
    ...pending, operations: [{ kind: "retry", costUsd: null }],
  }]).costUsd, null);
});

test("paired accounting reports byte and acceptance deltas with unknown costs", () => {
  const baseline = { model: "model@1", rows: [{
    id: "a", bytes: 100, accepted: true, operations: [{ kind: "query", costUsd: 0 }],
  }] };
  const candidate = { model: "model@1", rows: [{
    id: "a", bytes: 50, accepted: null, operations: [{ kind: "summary", costUsd: null }],
  }] };
  const result = compareUsage(baseline, candidate);
  assert.equal(result.contextBytesDelta, -50);
  assert.equal(result.acceptedDelta, -1);
  assert.equal(result.costPerAcceptedUsdDelta, null);
  assert.throws(() => compareUsage(baseline, { ...candidate, model: "model@2" }), /same pinned model/);
  assert.throws(() => compareUsage(baseline, { ...candidate, rows: [] }), /paired case IDs/);
});

test("paired replay identifies failing scenarios, binds inputs and selects a passing rollback", async () => {
  const normal = await runRegression();
  const changed = await runRegression({ injectRegression: true });
  assert.equal(normal.passed, true);
  assert.equal(changed.passed, false);
  assert.deepEqual(changed.comparison.filter(({ candidatePassed }) => !candidatePassed), [
    { scenario: "tools", baselinePassed: true, candidatePassed: false },
  ]);
  assert.equal(changed.candidate.scenarios.tools.falseClosures, 1);
  assert.equal(changed.candidate.scenarios.tools.duplicateEffects, 0);
  assert.equal(changed.rollbackConfigurationDigest, changed.baseline.configDigest);
  assert.notEqual(changed.candidate.configDigest, changed.baseline.configDigest);
  assert.deepEqual(changed.blindPackets.map(({ blindId }) => blindId), changed.blindKey.map(({ blindId }) => blindId));
  assert.ok(changed.blindPackets.every((packet) => !("profile" in packet)));
  assert.equal(normal.humanQuality, null);
  assert.equal(normal.modelCalls, 0);
  assert.equal(normal.providerSpendUsd, 0);
});
