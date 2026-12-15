const operation = (id, title, status, openedAt, owner, next, closedAt) => ({
  id, title, status, openedAt, owner, budgetUsd: 0, next, closedAt,
});

// Derive the queue from canonical approvals and the host's source reference.
export function operations({ local, approvals, owner, now }) {
  const current = local.reviews.at(-1);
  const entries = [...local.closedIncidents];
  if (current.source.revision !== local.source.revision && !local.source.withdrawnAt) {
    entries.push(operation("source", "Source revision changed", "Blocked", local.source.updatedAt,
      owner, "Refresh source and draft", null));
  }
  const expired = [current.artifactApprovalId, current.effectApprovalId]
    .map((id) => approvals.get(id))
    .filter((approval) => approval.status === "requested" && Date.parse(approval.expiresAt) <= now);
  if (expired.length && !local.source.withdrawnAt) {
    const earliest = expired.map((approval) => approval.expiresAt).sort()[0];
    entries.push(operation("expired", "Decision window expired", "Expired", earliest,
      owner, "Open a fresh review", null));
  }
  for (const review of local.reviews) {
    if (!review.deniedAt) continue;
    entries.push(operation(`denial-${review.version}`, `Local effect denied on revision ${review.version}`,
      review.denialClosedAt ? "Resolved" : "Needs acknowledgement", review.deniedAt, owner,
      review.denialClosedAt ? null : "Acknowledge denial", review.denialClosedAt));
  }
  return entries;
}

export function resolvedIncident(entry, closedAt) {
  return { ...entry, status: "Resolved", next: null, closedAt };
}
