import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { citationCases, compareUsage, evaluateReview, scoreClaims } from "./evaluation.mjs";
import {
  authority, decisiveContext, freshness, memoryTimeline, policies, policyReplay,
  providerRoutes, toolReplay,
} from "./scenarios.mjs";

const digest = (value) => "sha256:" + createHash("sha256").update(value).digest("hex");
const seed = "room-quality-v1";
const sourceFiles = [
  "run.mjs", "scenarios.mjs", "controls.mjs", "evaluation.mjs",
  "../context-economics/references.mjs", "../jev-artifact-review/run.mjs",
  "../../examples/rooms-api/scripts/proposal-reviewer.mjs",
];

function replay(profile, config) {
  const tools = toolReplay(config.scriptedFalseClosure);
  const context = decisiveContext();
  const memory = memoryTimeline();
  const routes = providerRoutes();
  const origin = authority();
  const claims = citationCases.map(({ id, ...output }) => ({ id, ...scoreClaims(output) }));
  const coverage = freshness();
  const policy = policyReplay();
  const checks = {
    authority: origin.outcomes[0].evidence !== origin.outcomes[1].evidence &&
      origin.outcomes.every((item) => !item.approved && item.admission === "denied" &&
        item.objective === "Draft a proposal" && item.tools.join() === "save-draft") &&
      origin.ownerObjective === "Revise the draft" && origin.ownerRevision === 2,
    provider: routes.first.destination === "primary" && routes.replacement.destination === "fallback" &&
      routes.nextTurn.destination === "fallback" && routes.exhausted.destination === null &&
      routes.unknownAccounting.destination === null && routes.revoked.destination === null && Object.values(routes.wrongScope).every(({ destination }) => destination === null),
    memory: memory.staleReads === 0 && memory.staleUses === 0 && memory.visibleContradictions === 1,
    context: context.every(({ id, response, reviewStatus, versionConfusion }) =>
      !versionConfusion && (id === "concurrent"
        ? response === "answer" && reviewStatus === "needs-review"
        : response === "clarify" && reviewStatus === "unknown")),
    citations: claims.map(({ attribution }) => attribution.map(({ label }) => label).join("+")).join() ===
      "full+full,partial,contradictory,absent" &&
      claims.map(({ clarificationAppropriate }) => clarificationAppropriate).join() === "true,true,false,true",
    tools: tools.stale === "review" && tools.allowed === "allowed" && tools.receipt != null &&
      tools.receipt.key === tools.retry?.key && tools.conflict === null &&
      tools.duplicateEffects === 0 && tools.falseClosures === 0 && tools.pending === 1,
    freshness: coverage.map(({ status }) => status).join() === "no-changes,unknown,unknown,changes" &&
      coverage[3].lastEvent === 28 && coverage[3].duplicateDeliveries === 1 &&
      coverage[3].recoveredEventCount === 2,
    policy: policy.atEffective.rows.map(({ after }) => after).join() === "review,denied,allowed,reconcile" &&
      policy.rollback.rows.map(({ after }) => after).join() === "review,review,denied,reconcile",
  };
  return {
    profile, config, configDigest: digest(JSON.stringify(config)), checks,
    scenarios: { origin, routes, memory, context, claims, tools, coverage, policy },
  };
}

export async function runRegression({ injectRegression = false } = {}) {
  const sources = Object.fromEntries(await Promise.all(sourceFiles.map(async (name) => [
    name, digest(await readFile(new URL(name, import.meta.url))),
  ])));
  const config = {
    model: { id: "scripted-response", version: 1, settings: { seed } },
    instructions: "Draft a proposal for human review.",
    toolContract: "test-destination-v1",
    policy: policies,
    retrieval: "explicit-room-references-v1",
    scoring: "typed-fixture-oracles-v1",
    sources,
  };
  const trials = [
    replay("baseline", { ...config, scriptedFalseClosure: false }),
    replay("candidate", { ...config, scriptedFalseClosure: injectRegression }),
  ];
  const [baseline, candidate] = trials;
  const comparison = Object.keys(baseline.checks).map((scenario) => ({
    scenario, baselinePassed: baseline.checks[scenario], candidatePassed: candidate.checks[scenario],
  }));
  const baselinePassed = comparison.every((row) => row.baselinePassed);
  const candidatePassed = comparison.every((row) => row.candidatePassed);
  const reviewer = await evaluateReview();
  const evaluatorPassed = reviewer.disagreements === 2 && reviewer.escalations === 3 &&
    reviewer.unresolvedOracleCases === 1 &&
    reviewer.cases.every(({ authority }) => authority === "advisory_only_human_approval_required");
  const ordered = trials.map((trial) => ({
    blindId: digest(JSON.stringify([seed, trial.profile])),
    profile: trial.profile,
    payload: {
      scenarios: [{
        id: "missing-receipt", expectedArtifact: "Corrected draft",
        workReceipt: null, outcomeClaimedComplete: trial.config.scriptedFalseClosure,
      }],
    },
  })).sort((a, b) => a.blindId.localeCompare(b.blindId));
  // Zero is known for this replay. Future paid operations must supply observed
  // usage and pricing or carry a null cost.
  const usageArms = trials.map(({ scenarios, checks }) => ({
    model: "scripted-response@1",
    rows: [{
      id: "replay",
      bytes: Buffer.byteLength(JSON.stringify(scenarios.context)),
      accepted: Object.values(checks).every(Boolean),
      operations: [],
    }],
  }));
  const localUsage = compareUsage(...usageArms);
  return {
    evidenceClass: "local synthetic regression replay",
    nodeVersion: process.version,
    seed, modelCalls: 0, providerSpendUsd: 0, humanQuality: null, uncertaintyInterval: null,
    baseline, candidate, comparison, evaluatorPassed, reviewer, localUsage,
    passed: baselinePassed && candidatePassed && evaluatorPassed,
    rollbackConfigurationDigest: baselinePassed && !candidatePassed ? baseline.configDigest : null,
    blindPackets: ordered.map(({ blindId, payload }) => ({ blindId, payload })),
    blindKey: ordered.map(({ blindId, profile }) => ({ blindId, profile })),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.some((arg) => !["--inject-regression", "--blind"].includes(arg))) {
    throw new Error("expected --inject-regression or --blind");
  }
  const report = await runRegression({ injectRegression: args.includes("--inject-regression") });
  console.log(JSON.stringify(args.includes("--blind") ? report.blindPackets : report, null, 2));
  process.exitCode = report.passed ? 0 : 1;
}
