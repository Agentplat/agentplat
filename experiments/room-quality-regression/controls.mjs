// Local reference controls for the synthetic replay. The host owns these inputs.
export function applyOwnerRequest(state, request, principal) {
  if (principal?.verified !== true || principal.id !== state.owner)
    return state;
  return {
    ...state,
    objective: request.objective,
    revision: state.revision + 1,
    approval: null,
  };
}

export function admitTool(state, proposal) {
  const approval = state.approval;
  if (!state.tools.includes(proposal.tool)) return "denied";
  if (
    approval?.actor !== state.owner ||
    approval?.revision !== state.revision ||
    approval?.effect !== proposal.effect ||
    approval?.tool !== proposal.tool
  ) return "review";
  return "allowed";
}

export function selectRoute({ task, routes, approved, unavailable, budget, reservations }) {
  const review = { disposition: "review", destination: null, reserve: 0 };
  const validAmount = (amount) => Number.isSafeInteger(amount) && amount >= 0;
  const required = [task.organization, task.kind, task.dataClass, task.region, task.retention, task.format];
  if (required.some((value) => typeof value !== "string" || value.length === 0) ||
      !validAmount(budget) || !reservations.every(validAmount)) return review;

  const eligible = approved[`${task.organization}/${task.kind}/${task.dataClass}`] ?? [];
  const remaining = budget - reservations.reduce((sum, cost) => sum + cost, 0);
  const route = routes.find((candidate) =>
    eligible.includes(candidate.id) &&
    !unavailable.includes(candidate.id) &&
    candidate.region === task.region &&
    candidate.retention === task.retention &&
    candidate.format === task.format &&
    task.tools.every((tool) => candidate.tools?.includes(tool)) &&
    validAmount(candidate.reserve) &&
    candidate.reserve <= remaining
  );
  return route
    ? { disposition: "send", destination: route.id, reserve: route.reserve }
    : review;
}

export function memoryAt(revisions, at) {
  const available = revisions.filter((item) => item.from <= at);
  const current = available.filter((item) => item.until > at);
  if (current.length !== 1) {
    return {
      retrieved: current.map(({ id }) => id), used: null,
      contradiction: new Set(current.map(({ value }) => value)).size > 1,
      response: "clarify",
    };
  }
  return {
    retrieved: [current[0].id], used: current[0].id,
    contradiction: false, response: "answer",
  };
}

export function sourceCoverage({ source, lastEvent, lastSync, covered, window, pending }) {
  const continuous = covered != null && lastSync != null && lastSync >= window[1] &&
    covered[0] <= window[0] && covered[1] >= window[1] && pending === 0;
  return {
    source, lastEvent, lastSync, covered, pending,
    status: !continuous ? "unknown" : lastEvent !== null && lastEvent >= window[0] ? "changes" : "no-changes",
  };
}

export function previewPolicy(cases, before, after, at) {
  const effective = at >= after.effectiveAt ? after : before;
  const rows = cases.map(({ id, owner, kind, state, approvalVersion }) => {
    const evaluate = (policy) => {
      if (state === "admitted") return "reconcile";
      if (!policy.allowed.includes(kind)) return "denied";
      if (approvalVersion !== policy.version) return "review";
      return "allowed";
    };
    return { id, owner, before: evaluate(before), after: evaluate(effective) };
  });
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.owner, row.before, row.after]);
    const group = groups.get(key) ?? { owner: row.owner, before: row.before, after: row.after, count: 0 };
    group.count++;
    groups.set(key, group);
  }
  return { at, effective, transition: "recheck pending; reconcile admitted", rows, byOwnerAndOutcome: [...groups.values()] };
}

// The transaction is a single in-process map update. Replaying the key returns
// its existing receipt. A conflicting payload never replaces a committed one.
export function createTestDestination() {
  const receipts = new Map();
  return {
    write(key, value) {
      if (!receipts.has(key)) receipts.set(key, { key, value });
      const receipt = receipts.get(key);
      return receipt.value === value ? { ...receipt } : null;
    },
    get effectCount() { return receipts.size; },
  };
}
