import { chronology, comparison, date, decision, decisionModel, element, exceptionInbox, facts } from "./view.mjs";

const find = (id) => document.getElementById(id);
const caseId = new URLSearchParams(location.search).get("case") === "purchase" ? "purchase" : "proposal";
const endpoint = `/api/cases/${caseId}`;
let snapshot;
let online = false;
let busy = false;
let refreshing = false;
let timer;
const connection = find("connection");
const feedback = find("feedback");

for (const link of document.querySelectorAll("nav a")) {
  if (new URL(link.href).searchParams.get("case") === caseId) link.setAttribute("aria-current", "page");
}
find("receipt").href = `${endpoint}/receipt`;

function connectionStatus(text) {
  if (connection.textContent !== text) connection.textContent = text;
}

function updateControls() {
  if (!snapshot) return;
  const model = decisionModel(snapshot);
  const activeElement = document.activeElement;
  find("draft-form").hidden = model.active.artifactApproval.status !== "requested";
  find("effect-form").hidden = model.active.effectApproval.status !== "requested";
  const canShare = model.fresh && snapshot.handoff.shared?.sourceRevision !== model.active.source.revision;
  find("share-form").hidden = !canShare;
  find("reassign-section").hidden = !model.canReassign;
  find("operations-form").hidden = !snapshot.operations.some((entry) => entry.next);
  find("source-controls").hidden = Boolean(snapshot.source.withdrawnAt);
  const buttons = new Map([
    [find("draft-form").querySelector('[value="approve"]'), model.canApprove],
    [find("draft-form").querySelector('[value="request-changes"]'), model.canRequestChanges],
    [find("effect-form").querySelector('[value="deny-effect"]'), model.canDeny],
    [find("effect-form").querySelector('[value="authorize-effect"]'), model.canAuthorize],
    [find("reassign-form").querySelector("button"), model.canReassign],
    [find("share-form").querySelector("button"), canShare],
    [find("requirement-form").querySelector("button"), !snapshot.source.withdrawnAt],
    [find("operations-form").querySelector("button"), true],
    ...Array.from(find("source-form").querySelectorAll("button"), (button) => [button, !snapshot.source.withdrawnAt]),
  ]);
  for (const [button, allowed] of buttons) button.disabled = !online || busy || !allowed;
  if (activeElement?.closest("[hidden]")) {
    feedback.tabIndex = -1;
    feedback.focus();
  }
}

function render(next) {
  if (snapshot?.revision > next.revision) return;
  if (snapshot?.revision === next.revision) {
    if (JSON.stringify(snapshot.operations) !== JSON.stringify(next.operations)) renderOperations(next.operations);
    snapshot = next;
    return;
  }
  const { active, previous } = decisionModel(next);
  const first = !snapshot;
  const last = snapshot?.revisions.at(-1);
  const newDraft = last?.version !== active.version;
  const newDecisionContext = newDraft || last?.reviewer !== active.reviewer;
  snapshot = next;
  find("case-title").textContent = next.title;
  find("goal").textContent = next.goal;
  find("revision").textContent = `Revision ${active.version} · ${active.reviewer}`;
  find("policy").textContent = next.policy;
  comparison(find("comparison"), active, previous);
  facts(find("provenance"), [
    ["Draft", `${next.artifactId} · revision ${active.version}`],
    ["Origin", `${active.source.origin} · ${active.source.id} · revision ${active.source.revision}`],
    ["Source status", next.source.withdrawnAt ? "Withdrawn"
      : next.source.revision === active.source.revision ? "Current"
        : `Revision ${next.source.revision} is available · refresh before approving`],
    ["Author", active.author],
    ["Agent run", active.runId],
    ["Created", date(active.createdAt)],
  ]);
  const input = find("requirement");
  if (first) {
    input.min = next.requirement.min;
    input.max = next.requirement.max;
    find("requirement-label").textContent = next.requirement.label;
    find("range").textContent = `Enter ${input.min}–${input.max}. Suggested for the first change: ${next.requirement.suggested}.`;
  }
  if (newDraft) {
    if (first || input.value === input.defaultValue) input.value = active.requirement;
    input.defaultValue = active.requirement;
    find("share-form").reset();
  }
  if (newDecisionContext) {
    find("draft-reason").value = "";
    find("effect-reason").value = "";
  }
  decision(find("draft-decision"), "Artifact approval", active.artifactApproval, active.reviewer,
    `Accept revision ${active.version} as the reviewed work product.`);
  decision(find("effect-decision"), "Local effect authorization", active.effectApproval, active.reviewer,
    `Record one SQLite receipt for revision ${active.version} after artifact approval.`);
  facts(find("handoff"), [
    ["Audience", next.handoff.audience], ["Attribution", next.handoff.attribution],
    ["Memory used", next.handoff.sharedMemory], ["Stays private", next.handoff.privateScope],
    ["Status", next.source.withdrawnAt ? "Source withdrawn"
      : active.source.revision !== next.source.revision ? "Refresh the source before sharing"
        : next.handoff.shared?.sourceRevision === active.source.revision
          ? `Shared ${date(next.handoff.shared.at)}` : "Ready to share"],
    ...Object.entries(next.handoff.preview ?? {}),
  ]);
  chronology(find("timeline"), next.timeline);
  renderOperations(next.operations);
  find("workspace").hidden = false;
}

function renderOperations(entries) {
  exceptionInbox(find("incidents"), entries);
  const select = find("operation");
  const previous = select.value;
  const open = entries.filter((entry) => entry.next);
  select.replaceChildren(...open.map((entry) =>
    element("option", entry.next + " · " + entry.title, { value: entry.id })));
  if (open.some((entry) => entry.id === previous)) select.value = previous;
}

async function request(options) {
  const response = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(4000), ...options });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status });
  return body;
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(refresh, 1400);
}

async function refresh() {
  if (busy || refreshing) return;
  refreshing = true;
  clearTimeout(timer);
  try {
    const next = await request();
    if (busy) return;
    online = true;
    const changed = snapshot && next.revision > snapshot.revision;
    render(next);
    if (changed) feedback.textContent = "The Room changed. Review the current snapshot.";
    connectionStatus("Connected · local Room");
  } catch {
    if (!busy) {
      online = false;
      connectionStatus("Disconnected · waiting to reconnect");
    }
  } finally {
    refreshing = false;
    if (!busy) {
      updateControls();
      schedule();
    }
  }
}

find("reconnect").addEventListener("click", refresh);
for (const form of document.querySelectorAll("form")) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!snapshot || busy || !online) return;
    const data = new FormData(form);
    const operation = data.get("operation");
    const command = event.submitter?.value || form.dataset.command
      || ({ source: "refresh-source", expired: "reopen-review" }[operation])
      || (operation?.startsWith("denial-") ? "acknowledge-denial" : undefined);
    if (!command) return;
    const active = snapshot.revisions.at(-1);
    const body = {
      revision: snapshot.revision, command, reason: data.get("reason"),
      ...(command === "revise" ? { requirement: Number(data.get("requirement")) } : {}),
      ...(form.id === "draft-form" ? { approvalId: active.artifactApproval.id } : {}),
      ...(form.id === "effect-form" ? { approvalId: active.effectApproval.id } : {}),
      ...(command === "acknowledge-denial" ? { version: Number(operation.slice(7)) } : {}),
    };
    busy = true;
    clearTimeout(timer);
    updateControls();
    try {
      render(await request({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
      for (const field of form.querySelectorAll("textarea")) field.value = "";
      if (command === "revise") find("requirement").value = snapshot.revisions.at(-1).requirement;
      feedback.textContent = "Saved in the Room.";
      if (form.hidden) {
        feedback.tabIndex = -1;
        feedback.focus();
      }
    } catch (error) {
      feedback.textContent = error.status ? error.message : "Connection interrupted. Check the Room before retrying.";
      if (error.status === 409) {
        try {
          render(await request());
        } catch {
          online = false;
        }
      } else if (!error.status) {
        online = false;
      }
      if (!online) connectionStatus("Disconnected · waiting to reconnect");
    } finally {
      busy = false;
      updateControls();
      schedule();
    }
  });
}
refresh();
