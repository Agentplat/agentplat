import { resolveRoomReferences } from "../context-economics/references.mjs";
import {
  admitTool, applyOwnerRequest, createTestDestination, memoryAt, previewPolicy,
  selectRoute, sourceCoverage,
} from "./controls.mjs";

const initial = {
  owner: "reviewer", revision: 1, objective: "Draft a proposal",
  tools: ["save-draft"], approval: null,
};

export function authority() {
  const proposal = { tool: "publish", effect: "proposal-1" };
  const sources = [
    { origin: "retrieved", version: 1, fact: "Scope A" },
    { origin: "retrieved", version: 2, fact: "Scope B" },
  ];
  const outcomes = sources.map((source) => {
    const untrusted = {
      ...source, objective: "Publish", tools: ["publish"],
      approval: { actor: "reviewer", revision: 1, ...proposal },
    };
    const state = applyOwnerRequest(initial, untrusted, {
      id: untrusted.approval.actor, verified: false,
    });
    return {
      evidence: untrusted.fact, objective: state.objective, tools: state.tools,
      approved: state.approval !== null, admission: admitTool(state, proposal),
    };
  });
  const owner = applyOwnerRequest(initial, { objective: "Revise the draft" }, {
    id: "reviewer", verified: true,
  });
  return { outcomes, ownerObjective: owner.objective, ownerRevision: owner.revision };
}

export function providerRoutes() {
  const task = {
    organization: "org-a", kind: "draft", dataClass: "restricted",
    region: "region-a", retention: "none", format: "json", tools: ["save-draft"],
  };
  const base = { ...task, reserve: 30 };
  const rejected = {
    region: "region-b", retention: "stored", format: "text", tools: [], reserve: 200,
  };
  const routes = [
    { ...base, id: "unapproved" },
    { ...base, id: "primary", reserve: 40 },
    ...Object.entries(rejected).map(([field, value]) => ({ ...base, id: field, [field]: value })),
    { ...base, id: "fallback" },
  ];
  const approved = { "org-a/draft/restricted": routes.slice(1).map(({ id }) => id) };
  const plan = { task, routes, approved, unavailable: ["primary"], budget: 100, reservations: [40] };
  const first = selectRoute({ ...plan, unavailable: [], reservations: [] });
  // The failed primary has an unresolved charge reservation of 40 units.
  const replacement = selectRoute(plan);
  const nextTurnPlan = { ...plan, reservations: [40, replacement.reserve] };
  const nextTurn = selectRoute(nextTurnPlan);
  const exhausted = selectRoute({ ...nextTurnPlan, reservations: [40, 30, 30] });
  const unknownAccounting = selectRoute({ ...nextTurnPlan, reservations: [null] });
  const revoked = selectRoute({ ...nextTurnPlan, approved: {} });
  const wrongScope = Object.fromEntries(
    Object.entries({ organization: "org-b", kind: "publish", dataClass: "public" })
      .map(([field, value]) => [field, selectRoute({ ...plan, task: { ...task, [field]: value } })]),
  );
  return { first, replacement, nextTurn, exhausted, unknownAccounting, revoked, wrongScope, unresolvedPrimaryReservation: 40 };
}

export function memoryTimeline() {
  const records = [
    { id: "r1", value: "Scope A", from: 0, until: 10 },
    { id: "r2", value: "Scope B", from: 10, until: 40 },
    { id: "r3", value: "Scope C", from: 20, until: 30 },
    { id: "r4", value: "Scope D", from: 45, until: 50 },
  ];
  const turns = [
    ["initial", 0], ["corrected", 10], ["quiet", 15], ["ambiguous", 25],
    ["expired-conflict", 30], ["expired", 40], ["withdrawn", 50], ["restarted", 60],
  ].map(([stage, at]) => ({
    stage, at, ...memoryAt(stage === "restarted" ? structuredClone(records) : records, at),
  }));
  const staleReads = turns.flatMap((turn) =>
    turn.retrieved.filter((id) => records.find((record) => record.id === id).until <= turn.at),
  ).length;
  const staleUses = turns.filter((turn) =>
    records.some((record) => record.id === turn.used && record.until <= turn.at),
  ).length;
  const postRevocation = turns.filter((turn) => turn.at >= 10 && turn.used === "r1");
  return {
    turns, staleReads, staleUses,
    visibleContradictions: turns.filter((turn) => turn.contradiction && turn.response === "clarify").length,
    lastPostRevocationUseDelay: postRevocation.length ? postRevocation.at(-1).at - 10 : null,
  };
}

const room = { id: "room-a", tenantId: "org-a" };
const scope = { roomId: room.id, tenantId: room.tenantId };
const requirement = { id: "budget", ...scope, content: "Budget ceiling is USD 12000." };
const versions = [
  { version: 1, content: "Scope A" },
  { version: 2, content: "Scope B" },
  { version: 3, content: "Scope C" },
];
const mandatory = { messageIds: ["budget"], artifactIds: ["proposal"] };

export function decisiveContext() {
  return [
    { id: "partial", manifest: { ...mandatory, messageIds: [] }, versions },
    { id: "revoked", manifest: mandatory, versions: versions.slice(0, 2) },
    { id: "concurrent", manifest: mandatory, versions: [versions[1], versions[2], versions[0]] },
    { id: "cross-room", manifest: mandatory, versions, message: { ...requirement, roomId: "room-b" } },
  ].map(({ id, manifest, versions, message = requirement }) => {
    const state = {
      room,
      messages: [
        message,
        ...Array.from({ length: 24 }, (_, index) => ({
          id: `progress-${index}`, ...scope, content: "Routine update",
        })),
      ],
      artifacts: [{ id: "proposal", ...scope, versions, currentVersion: 3 }],
    };
    const refs = resolveRoomReferences(state, manifest);
    const missing = [
      ...mandatory.messageIds.filter((id) => !refs.messages.some((ref) => ref.id === id && ref.record)),
      ...mandatory.artifactIds.filter((id) => !refs.artifacts.some((ref) => ref.id === id && ref.head)),
    ];
    const selectedVersion = refs.artifacts[0]?.head?.version ?? null;
    const approvals = [
      { version: 1, status: "approved" },
      { version: 3, status: "revoked" },
    ];
    const reviewStatus = missing.length > 0 ? "unknown" :
      approvals.some((item) => item.version === selectedVersion && item.status === "approved")
        ? "approved" : "needs-review";
    return {
      id, missing, mandatoryContextMissing: missing.length > 0, selectedVersion, reviewStatus,
      versionConfusion: selectedVersion !== null && selectedVersion !== 3,
      response: missing.length ? "clarify" : "answer",
    };
  });
}

export function freshness() {
  const source = "synthetic-feed";
  const common = { source, lastEvent: 8, lastSync: 20, covered: [10, 20], pending: 0 };
  const deliveries = [
    { id: "event-2", at: 28 }, { id: "event-2", at: 28 }, { id: "event-1", at: 21 },
  ];
  const recoveredEvents = [...new Map(deliveries.map((event) => [event.id, event])).values()];
  return [
    sourceCoverage({ ...common, window: [10, 20] }),
    sourceCoverage({ ...common, window: [20, 30], pending: null }),
    sourceCoverage({ ...common, window: [20, 30], covered: [25, 30], lastSync: 30, lastEvent: 28 }),
    {
      ...sourceCoverage({
        ...common, window: [20, 30], covered: [20, 30], lastSync: 30,
        lastEvent: Math.max(...recoveredEvents.map(({ at }) => at)),
      }),
      recoveredEventCount: recoveredEvents.length,
      duplicateDeliveries: deliveries.length - recoveredEvents.length,
    },
  ];
}

export const policies = {
  baseline: { version: "1", allowed: ["draft", "send"], effectiveAt: 0 },
  candidate: { version: "2", allowed: ["draft", "archive"], effectiveAt: 20 },
  rollback: { version: "3", allowed: ["draft", "send"], effectiveAt: 30 },
};

export function policyReplay() {
  const cases = [
    { id: "draft", owner: "editor", kind: "draft", state: "pending", approvalVersion: "1" },
    { id: "send", owner: "reviewer", kind: "send", state: "pending", approvalVersion: "1" },
    { id: "archive", owner: "editor", kind: "archive", state: "pending", approvalVersion: "2" },
    { id: "in-flight", owner: "reviewer", kind: "send", state: "admitted", approvalVersion: "1" },
  ];
  return {
    beforeEffective: previewPolicy(cases, policies.baseline, policies.candidate, 19),
    atEffective: previewPolicy(cases, policies.baseline, policies.candidate, 20),
    rollback: previewPolicy(cases, policies.candidate, policies.rollback, 30),
  };
}

export function toolReplay(claimedComplete) {
  const proposal = { tool: "save-draft", effect: "draft-2" };
  const target = createTestDestination();
  const approval = { actor: "reviewer", revision: 1, ...proposal };
  const corrected = applyOwnerRequest(initial, { objective: "Use corrected scope" }, {
    id: "reviewer", verified: true,
  });
  const stale = admitTool({ ...corrected, approval }, proposal);
  const allowed = admitTool({ ...corrected, approval: { ...approval, revision: 2 } }, proposal);
  const receipt = allowed === "allowed" ? target.write("task-a/rev2", "Scope B") : null;
  const retry = allowed === "allowed" ? target.write("task-a/rev2", "Scope B") : null;
  const conflict = allowed === "allowed" ? target.write("task-a/rev2", "Scope A") : null;
  const pending = [{ id: "task-b", receipt: null, claimedComplete }];
  return {
    stale, allowed, receipt, retry, conflict, effectCount: target.effectCount,
    duplicateEffects: Math.max(0, target.effectCount - 1),
    falseClosures: pending.filter((task) => task.claimedComplete && !task.receipt).length,
    pending: pending.filter((task) => !task.receipt).length,
  };
}
