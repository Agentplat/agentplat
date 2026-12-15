export function element(tag, text, attributes = {}) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  for (const [key, value] of Object.entries(attributes)) result.setAttribute(key, value);
  return result;
}

export function facts(list, entries) {
  list.replaceChildren(...entries.flatMap(([name, value]) => [element("dt", name), element("dd", value)]));
}

export function date(value) {
  return new Date(value).toLocaleString();
}

export function comparison(container, current, previous) {
  const heading = (text, scope) => element("th", text, { scope });
  const table = element("table", undefined, { "aria-label": "Draft fields by revision" });
  const header = element("thead");
  const row = element("tr");
  row.append(heading("Field", "col"));
  if (previous) row.append(heading(`Revision ${previous.version}`, "col"));
  row.append(heading(`Revision ${current.version}`, "col"));
  header.append(row);
  const body = element("tbody");
  for (const label of new Set([...Object.keys(previous?.content ?? {}), ...Object.keys(current.content)])) {
    const row = element("tr");
    row.append(heading(label, "row"));
    const before = previous?.content[label];
    const after = current.content[label];
    if (previous) row.append(element("td", before ?? "Absent"));
    const cell = element("td", after ?? "Absent");
    if (previous && before !== after) {
      cell.classList.add("changed");
      cell.append(element("strong", " · Changed"));
    }
    row.append(cell);
    body.append(row);
  }
  table.append(header, body);
  const wrap = element("div", undefined, { class: "table-wrap" });
  wrap.append(table);
  container.replaceChildren(wrap);
}

const labels = {
  requested: "Awaiting decision", approved: "Approved", rejected: "Denied",
  needs_revision: "Changes requested", expired: "Expired",
};

export function decision(container, heading, approval, reviewer, consequence) {
  const details = element("dl", undefined, { class: "facts" });
  facts(details, [
    ["Status", labels[approval.status]], ["Assigned to", reviewer],
    ["Consequence", consequence], ["Cost", "USD 0 · local simulation"],
    ["Decision expires", date(approval.expiresAt)],
    ...(approval.comment ? [["Recorded reason", approval.comment]] : []),
  ]);
  container.classList.add("decision");
  container.replaceChildren(element("h3", heading), details);
}

const visibleEvents = new Map([
  ["room_created", "Room created"], ["message_created", "Room message"],
  ["task_run_completed", "Agent task completed"], ["artifact_updated", "New draft revision"],
  ["approval_requested", "Decision requested"], ["approval_granted", "Approval recorded"],
  ["approval_rejected", "Denial recorded"], ["approval_needs_revision", "Changes requested"],
  ["approval_expired", "Decision expired"],
  ["review_reassigned", "Review transferred"], ["handoff_shared", "Research shared"],
  ["source_updated", "Source revised"], ["source_withdrawn", "Source withdrawn"],
  ["denial_acknowledged", "Effect denial acknowledged"],
]);

export function chronology(container, events) {
  container.replaceChildren(...events.filter((event) => visibleEvents.has(event.type)).reverse().map((event) => {
    const item = element("li");
    item.append(element("strong", `${visibleEvents.get(event.type)} · ${event.actor}`),
      element("time", date(event.at), { datetime: event.at }));
    if (event.detail) item.append(element("p", event.detail));
    return item;
  }));
}

export function decisionModel(snapshot, now = Date.now()) {
  const active = snapshot.revisions.at(-1);
  const pending = (approval) => approval.status === "requested";
  const live = (approval) => pending(approval) && Date.parse(approval.expiresAt) > now;
  const fresh = active.source.revision === snapshot.source.revision && !snapshot.source.withdrawnAt;
  return {
    active, previous: snapshot.revisions.at(-2), fresh,
    canApprove: fresh && live(active.artifactApproval),
    canRequestChanges: live(active.artifactApproval) && !snapshot.source.withdrawnAt,
    canDeny: live(active.effectApproval),
    canAuthorize: fresh && live(active.effectApproval) && active.artifactApproval.status === "approved",
    canReassign: live(active.artifactApproval) || live(active.effectApproval),
  };
}

function age(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  return minutes < 1 ? "Under 1 minute" : `${minutes} min`;
}

export function exceptionInbox(container, incidents) {
  if (!incidents.length) {
    container.replaceChildren(element("p", "No exceptions in this case."));
    return;
  }
  const table = element("table", undefined, { "aria-label": "Operations exceptions" });
  const head = element("thead");
  const header = element("tr");
  for (const field of ["Exception", "Status", "Age at last update", "Owner", "Budget", "Next action"]) {
    header.append(element("th", field, { scope: "col" }));
  }
  head.append(header);
  const body = element("tbody");
  for (const entry of incidents.toReversed()) {
    const row = element("tr");
    row.append(element("th", entry.title, { scope: "row" }));
    const end = entry.closedAt ? ` · ${date(entry.closedAt)}` : "";
    for (const cell of [entry.status + end, age(entry.openedAt), entry.owner, `USD ${entry.budgetUsd}`, entry.next ?? "Complete"]) {
      row.append(element("td", cell));
    }
    body.append(row);
  }
  table.append(head, body);
  const wrap = element("div", undefined, { class: "table-wrap" });
  wrap.append(table);
  container.replaceChildren(wrap);
}
