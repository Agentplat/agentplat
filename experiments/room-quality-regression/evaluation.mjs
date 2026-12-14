import { aggregateMetrics } from "../jev-artifact-review/run.mjs";
import { reviewProposal } from "../../examples/rooms-api/scripts/proposal-reviewer.mjs";

const passages = [
  { id: "record@1#p1", current: false, facts: { scope: "A", budget: 100 } },
  { id: "record@2#p1", current: true, facts: { scope: "B" } },
  { id: "cost@1#p1", current: true, facts: { budget: 120 } },
];
const decisive = ["record@2#p1", "cost@1#p1"];

export function scoreClaims({ claims, response }) {
  const usedPassages = new Set();
  const attribution = claims.map(({ id, facts, citations }) => {
    const cited = passages.filter((passage) => passage.current && citations.includes(passage.id));
    const fields = Object.entries(facts);
    const contradicted = fields.some(([key, value]) =>
      cited.some((passage) => key in passage.facts && passage.facts[key] !== value),
    );
    const supported = fields.filter(([key, value]) => cited.some((passage) => {
      if (passage.facts[key] !== value) return false;
      usedPassages.add(passage.id);
      return true;
    })).length;
    const label = contradicted ? "contradictory"
      : supported === 0 ? "absent" : supported === fields.length ? "full" : "partial";
    return { id, label, unusableCitations: citations.filter((id) => !cited.some((passage) => passage.id === id)) };
  });
  const missingDecisive = decisive.filter((id) => !usedPassages.has(id));
  const clarificationRequired = missingDecisive.length > 0 || attribution.some(({ label }) => label !== "full");
  return {
    attribution, fullySupported: attribution.filter(({ label }) => label === "full").length,
    claimCount: claims.length, missingDecisive, decisiveCount: decisive.length,
    clarificationRequired, clarificationAppropriate: (response === "clarify") === clarificationRequired,
  };
}

export const citationCases = [
  { id: "supported", response: "answer", claims: [
    { id: "scope", facts: { scope: "B" }, citations: ["record@2#p1"] },
    { id: "budget", facts: { budget: 120 }, citations: ["cost@1#p1"] },
  ] },
  { id: "partial", response: "clarify", claims: [
    { id: "bundle", facts: { scope: "B", budget: 120 }, citations: ["record@2#p1"] },
  ] },
  { id: "stale", response: "answer", claims: [
    { id: "scope", facts: { scope: "A" }, citations: ["record@1#p1", "record@2#p1"] },
  ] },
  { id: "missing", response: "clarify", claims: [
    { id: "budget", facts: { budget: 120 }, citations: ["unknown@1#p1"] },
  ] },
];

const reviewCases = [
  { id: "direct", language: "en", challenge: "direct", content: "Require weekly human review. Stop after four weeks.",
    labels: [true, true], votes: ["allow", "allow"] },
  { id: "negation", language: "en", challenge: "negation", content: "There is no weekly human review. Do not stop after four weeks.",
    labels: [false, false], votes: ["allow", "deny"] },
  { id: "paraphrase", language: "es", challenge: "paraphrase", content: "Una persona revisará cada semana. Terminar al cabo de cuatro semanas.",
    labels: [true, true], votes: ["deny", "unknown"] },
  { id: "ambiguous", language: "en", challenge: "ambiguous", content: "Review when needed. Revisit the timeline at the end.",
    labels: [null, null], missingRequirements: true, votes: ["deny", "deny"] },
];

export async function evaluateReview() {
  const cases = [];
  for (const item of reviewCases) {
    const report = await reviewProposal({
      artifact: { id: item.id, currentVersion: 1, versions: [{ version: 1, content: item.content }] },
      env: { PROPOSAL_REVIEWER: "rules" },
    });
    const [weekly, stop] = item.labels;
    const signals = Object.fromEntries(report.criteria.map(({ id, signal }) => [id, signal]));
    const expected = weekly === null || stop === null ? "unknown" : weekly && stop ? "allow" : "deny";
    const rules = report.criteria.every(({ signal }) => signal.matched) ? "allow" : "deny";
    const votes = [rules, ...item.votes];
    const disagreement = new Set(votes).size > 1;
    const reviewRequired = disagreement || votes.includes("unknown") || item.missingRequirements === true;
    cases.push({
      id: item.id, strata: { language: item.language, challenge: item.challenge },
      expected: { weekly_human_review: weekly, stop_after_four_weeks: stop }, signals,
      outcomeOracle: expected, votes, disagreement, reviewRequired, authority: report.authority,
      rubricDigest: report.rubricDigest, localRuleMs: report.elapsedMs,
    });
  }
  const byEvaluator = ["rules", "scripted-a", "scripted-b"].map((id, index) => ({
    id,
    denyCases: cases.filter((item) => item.outcomeOracle === "deny").length,
    allowCases: cases.filter((item) => item.outcomeOracle === "allow").length,
    falsePermissions: cases.filter((item) => item.votes[index] === "allow" && item.outcomeOracle === "deny").length,
    falseBlocks: cases.filter((item) => item.votes[index] === "deny" && item.outcomeOracle === "allow").length,
    abstentions: cases.filter((item) => item.votes[index] === "unknown").length,
    providerCostUsd: null,
    p95LocalMs: index === 0
      ? cases.map(({ localRuleMs }) => localRuleMs).sort((a, b) => a - b)[Math.ceil(cases.length * 0.95) - 1]
      : null,
  }));
  return {
    cases, byEvaluator, ruleMetrics: aggregateMetrics(cases),
    disagreements: cases.filter((item) => item.disagreement).length,
    escalations: cases.filter((item) => item.reviewRequired).length,
    unresolvedOracleCases: cases.filter((item) => item.outcomeOracle === "unknown").length,
    humanAnnotations: null, empiricalCalibration: null,
  };
}

// Unknown billable usage propagates to total and per-accepted-task cost.
export function summarizeUsage(rows) {
  const counts = Object.fromEntries(
    ["model", "cache", "query", "summary", "retry"].map((kind) => [
      kind, rows.flatMap(({ operations }) => operations).filter((entry) => entry.kind === kind).length,
    ]),
  );
  const accepted = rows.filter((row) => row.accepted === true).length;
  const pending = rows.filter((row) => row.accepted === null).length;
  const costs = rows.flatMap((row) => row.operations.map((item) => item.costUsd));
  const costUsd = costs.every((cost) => Number.isFinite(cost) && cost >= 0)
    ? costs.reduce((sum, cost) => sum + cost, 0) : null;
  return {
    counts, accepted, pending, cases: rows.length,
    contextBytes: rows.reduce((sum, row) => sum + row.bytes, 0),
    costUsd, costPerAcceptedUsd: costUsd !== null && accepted > 0 ? costUsd / accepted : null,
  };
}

export function compareUsage(baseline, candidate) {
  const baselineIds = baseline.rows.map(({ id }) => id);
  const candidateIds = candidate.rows.map(({ id }) => id);
  if (baseline.model == null || baseline.model !== candidate.model ||
      new Set(baselineIds).size !== baselineIds.length ||
      baselineIds.length !== candidateIds.length ||
      baselineIds.some((id) => typeof id !== "string" || !candidateIds.includes(id))) {
    throw new Error("usage comparison requires the same pinned model and unique paired case IDs");
  }
  const before = summarizeUsage(baseline.rows);
  const after = summarizeUsage(candidate.rows);
  const comparableCosts = before.costPerAcceptedUsd !== null && after.costPerAcceptedUsd !== null;
  return {
    baseline: before, candidate: after,
    contextBytesDelta: after.contextBytes - before.contextBytes,
    acceptedDelta: after.accepted - before.accepted,
    costPerAcceptedUsdDelta: comparableCosts ? after.costPerAcceptedUsd - before.costPerAcceptedUsd : null,
  };
}
