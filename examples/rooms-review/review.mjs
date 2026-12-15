import { createHash } from "node:crypto";
import { BoundedContextBuilder, RoomService } from "@agentplat/rooms";
import { DefaultAgentRuntime } from "@agentplat/runtime";
import { operations, resolvedIncident } from "./operations.mjs";
import { getScenario } from "./scenarios.mjs";
import { openStore, ReviewError } from "./store.mjs";

const tenantId = "local-review";
const action = "task.run.external_write";
const participants = {
  researcher: { type: "agent", displayName: "Research agent", role: "researcher",
    permissions: ["task.run"], runtime: { platform: "research" } },
  writer: { type: "agent", displayName: "Drafting agent", role: "writer",
    permissions: ["task.run", action], runtime: { platform: "draft" } },
  reviewer: { type: "human", displayName: "Primary reviewer", role: "reviewer",
    permissions: ["approval.resolve"] },
  backup: { type: "human", displayName: "Backup reviewer", role: "reviewer",
    permissions: ["approval.resolve"] },
};
const digest = (value) => `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
const approvalWindow = 60 * 60 * 1000;

function requireCondition(condition, message, status = 409) {
  if (!condition) throw new ReviewError(status, message);
}

function note(value) {
  requireCondition(typeof value === "string" && value.trim().length > 0 && value.length <= 500,
    "Enter a reason of 1–500 characters.", 400);
  return value.trim();
}

function requireNumber(value, scenario) {
  requireCondition(Number.isInteger(value) && value >= scenario.min && value <= scenario.max,
    `Enter a whole number from ${scenario.min} to ${scenario.max}.`, 400);
  return value;
}

function artifactResult(title, content) {
  return { status: "completed", result: { artifact: { title, content, contentType: "application/json" } } };
}

function openCase(snapshot, id, scenario, clock) {
  const { repository, local } = snapshot;
  const actor = (role) => `${id}-${role}`;
  const proposalId = `${id}-draft`;
  const runtime = new DefaultAgentRuntime();
  runtime.registerProvider("research", {
    async run(_agent, { input: [context] }) {
      return artifactResult("Research evidence", {
        Source: scenario.source,
        Finding: local.source.finding,
        Policy: context.memory.find((entry) => entry.scope === "room").content,
      });
    },
  });
  runtime.registerProvider("draft", {
    supportedCheckpoints: ["pre_action"],
    async run(_agent, { input: [context], metadata }, hooks) {
      if (metadata.expectedArtifactKind === "effect-receipt") {
        const operationId = context.task.id;
        await hooks.checkpoint({ checkpoint: "pre_action", payload: { operationId } });
        const binding = local.reviews.at(-1);
        local.effects.push({
          operationId, artifactId: proposalId, version: binding.version,
          authorizationId: binding.effectApprovalId, recordedAt: clock().toISOString(),
        });
        return artifactResult("Effect receipt", { operationId });
      }
      const evidence = context.artifacts.find((artifact) => artifact.type === "evidence");
      const reference = context.transcript.find((message) => message.id === local.requirementMessageId);
      if (!evidence || !reference) throw new Error("Draft inputs missing");
      return artifactResult(scenario.title, scenario.draft(reference.metadata.requirement));
    },
  });
  const contextBuilder = new BoundedContextBuilder({
    clock,
    selectContext(_state, task) {
      return task.expectedArtifactKind === "draft-output"
        ? { scope: "thread", threadId: local.requirementMessageId, artifactIds: [local.evidenceId] }
        : { scope: "room" };
    },
  });
  const rooms = new RoomService({
    repository, runtime, clock, contextBuilder, requireProtectedActionCheckpoints: true,
  });
  const state = () => rooms.getRoomState(tenantId, id);
  const events = () => repository.listEvents(tenantId, id);
  const message = (role, content, metadata) => rooms.sendMessage(tenantId, id, {
    authorParticipantId: actor(role), startThread: true, role: participants[role].type === "human" ? "human" : "agent",
    content, metadata,
  });

  async function run(role, kind, instruction) {
    const task = await rooms.createTask(tenantId, id, {
      stepId: `${kind}-${local.reviews.length + 1}`, assignedParticipantId: actor(role), instruction,
      expectedArtifactKind: kind, expectedOutput: kind, actionLevel: "draft",
    });
    const result = await rooms.runTask(tenantId, id, task.id);
    const current = await state();
    return current.artifacts.find((artifact) => artifact.provenance.runId === result.id);
  }

  async function request(targetType, targetId) {
    return rooms.requestApproval(tenantId, id, {
      targetType, targetId, requestedBy: actor("writer"),
      expiresAt: new Date(clock().getTime() + approvalWindow).toISOString(),
    });
  }

  async function publish(requirement, role, reason) {
    const instruction = await message(role,
      `${scenario.requirement}: ${requirement}. ${reason}`, { requirement });
    local.requirementMessageId = instruction.id;
    const draft = await run("writer", "draft-output", "Draft the current requirement using Room evidence.");
    const content = draft.versions[0].content;
    const version = local.reviews.length + 1;
    if (version === 1) {
      await rooms.createArtifact(tenantId, id, {
        id: proposalId, title: scenario.title, type: "review-draft", content,
        createdBy: actor("writer"), provenance: draft.provenance,
      });
    } else {
      await rooms.createArtifactVersion(tenantId, id, proposalId, { content, createdBy: actor("writer") });
    }
    const task = await rooms.createTask(tenantId, id, {
      id: `${id}-local-effect-${version}`, stepId: `local-effect-${version}`,
      assignedParticipantId: actor("writer"),
      instruction: "Record one receipt in this example's SQLite store.",
      expectedOutput: "Local receipt", expectedArtifactKind: "effect-receipt",
      actionLevel: "external_write", approvalRequired: true,
    });
    const artifactApproval = await request("artifact", proposalId);
    const effectApproval = await request("task", task.id);
    local.reviews.push({
      version, requirement, draftId: draft.id,
      source: { id: local.source.id, revision: local.source.revision, origin: local.source.origin,
        digest: digest(local.source.finding) },
      artifactApprovalId: artifactApproval.id, effectApprovalId: effectApproval.id,
      taskId: task.id, reviewer: "reviewer",
    });
  }

  return {
    async seed() {
      Object.assign(local, {
        reviews: [], effects: [], closedIncidents: [],
        source: { id: `${id}-source`, revision: 1, origin: scenario.source, finding: scenario.evidence },
        handoff: null,
      });
      await rooms.createRoom(tenantId, { id, title: scenario.title, goal: scenario.goal });
      for (const [role, participant] of Object.entries(participants)) {
        await rooms.addParticipant(tenantId, id, {
          ...participant, id: actor(role),
        });
      }
      await rooms.writeMemory(tenantId, id, {
        scope: "room", content: scenario.memory, source: "scenario-policy", provenance: { shared: true },
      }, actor("researcher"));
      await rooms.writeMemory(tenantId, id, {
        scope: "agent", scopeId: actor("researcher"), content: scenario.privateMemory,
        source: "research-working-note",
      }, actor("researcher"));
      const evidence = await run("researcher", "evidence", "Extract the relevant synthetic evidence.");
      local.evidenceId = evidence.id;
      await publish(scenario.initial, "reviewer", "Initial case requirement.");
    },

    async apply(input) {
      const current = await state();
      const revision = local.reviews.at(-1);
      const findApproval = (id) => current.approvals.find((approval) => approval.id === id);
      const artifactApproval = findApproval(revision.artifactApprovalId);
      const effectApproval = findApproval(revision.effectApprovalId);
      const reviewer = revision.reviewer;
      const resolve = (approval, decision, comment) => rooms.resolveApproval(
        tenantId, approval.id, decision, { decidedBy: actor(reviewer), comment },
      );
      const now = clock();
      const incidents = operations({
        local, approvals: new Map(current.approvals.map((approval) => [approval.id, approval])),
        owner: participants[reviewer].displayName, now: now.getTime(),
      });
      function sourceAvailable() {
        requireCondition(!local.source.withdrawnAt, "The source was withdrawn.");
      }
      function incident(id) {
        const entry = incidents.find((item) => item.id === id && item.next);
        requireCondition(entry, "This exception is no longer open.");
        return entry;
      }
      async function closeOpen(approval, decision, reason) {
        if (approval.status !== "requested") return;
        if (Date.parse(approval.expiresAt) <= now.getTime()) {
          await rooms.expireApproval(tenantId, approval.id, {
            expectedExpiresAt: approval.expiresAt, expiredBy: actor(reviewer),
          });
        } else {
          await resolve(approval, decision, reason);
        }
      }
      async function revise(requirement, reason) {
        sourceAvailable();
        await closeOpen(artifactApproval, "needs_revision", reason);
        await closeOpen(effectApproval, "rejected", "Superseded by a new draft.");
        if (revision.source.revision !== local.source.revision) {
          const evidence = await run("researcher", "evidence", "Extract evidence from the revised source.");
          local.evidenceId = evidence.id;
        }
        await publish(requirement, reviewer, reason);
        local.closedIncidents.push(...incidents
          .filter((entry) => entry.next && ["expired", "source"].includes(entry.id))
          .map((entry) => resolvedIncident(entry, now.toISOString())));
      }
      switch (input.command) {
        case "revise": {
          const requirement = requireNumber(input.requirement, scenario);
          requireCondition(requirement !== revision.requirement || revision.source.revision !== local.source.revision
            || artifactApproval.status === "needs_revision",
          "Change the requirement or request corrections before drafting.");
          await revise(requirement, note(input.reason));
          break;
        }
        case "request-changes":
        case "approve": {
          requireCondition(input.approvalId === artifactApproval.id, "Select the current draft approval.");
          sourceAvailable();
          const approving = input.command === "approve";
          if (approving) {
            requireCondition(revision.source.revision === local.source.revision, "Refresh the source before approving.");
          }
          await resolve(artifactApproval, approving ? "approved" : "needs_revision", note(input.reason));
          break;
        }
        case "deny-effect":
        case "authorize-effect": {
          requireCondition(input.approvalId === effectApproval.id, "Select the current effect request.");
          const reason = note(input.reason);
          if (input.command === "deny-effect") {
            const denial = await resolve(effectApproval, "rejected", reason);
            revision.deniedAt = denial.decidedAt;
            break;
          }
          sourceAvailable();
          requireCondition(artifactApproval.status === "approved", "Approve this draft before authorizing the local effect.");
          requireCondition(revision.source.revision === local.source.revision, "Refresh the source before authorizing an effect.");
          await resolve(effectApproval, "approved", reason);
          await rooms.runTask(tenantId, id, revision.taskId, {
            async onCheckpoint({ checkpoint, task, payload }) {
              if (checkpoint !== "pre_action") return { allowed: true };
              return { allowed: task.id === revision.taskId && payload?.operationId === revision.taskId
                && !local.effects.some((effect) => effect.operationId === task.id) };
            },
          });
          break;
        }
        case "reassign": {
          requireCondition(artifactApproval.status === "requested" || effectApproval.status === "requested",
            "There is no open decision to transfer.");
          revision.reviewer = reviewer === "reviewer" ? "backup" : "reviewer";
          await message(reviewer, `Review assigned to ${participants[revision.reviewer].displayName}. ${note(input.reason)}`,
            { audit: "review_reassigned", to: actor(revision.reviewer) });
          break;
        }
        case "share": {
          sourceAvailable();
          requireCondition(revision.source.revision === local.source.revision, "Refresh the source before sharing.");
          requireCondition(local.handoff?.sourceRevision !== revision.source.revision, "The current research summary is already shared.");
          const evidence = current.artifacts.find((item) => item.id === local.evidenceId).versions[0].content;
          const shared = await message("researcher", Object.values(evidence).join("\n"),
            { audit: "handoff_shared", source: revision.source });
          local.handoff = { at: shared.createdAt, sourceRevision: revision.source.revision, evidence };
          break;
        }
        case "update-source": {
          sourceAvailable();
          const reason = note(input.reason);
          local.source.revision += 1;
          local.source.finding = reason;
          local.source.updatedAt = now.toISOString();
          await message(reviewer, `Source advanced to revision ${local.source.revision}. ${reason}`, { audit: "source_updated" });
          break;
        }
        case "withdraw-source": {
          sourceAvailable();
          const reason = note(input.reason);
          await closeOpen(artifactApproval, "rejected", "Source withdrawn.");
          await closeOpen(effectApproval, "rejected", "Source withdrawn.");
          local.source.withdrawnAt = now.toISOString();
          local.closedIncidents.push(...incidents
            .filter((entry) => entry.next && ["expired", "source"].includes(entry.id))
            .map((entry) => resolvedIncident(entry, now.toISOString())));
          await message(reviewer, `Source withdrawn. ${reason}`, { audit: "source_withdrawn" });
          break;
        }
        case "refresh-source":
        case "reopen-review": {
          incident(input.command === "refresh-source" ? "source" : "expired");
          await revise(revision.requirement, note(input.reason));
          break;
        }
        case "acknowledge-denial": {
          const review = local.reviews.find((entry) => entry.version === input.version);
          requireCondition(review?.deniedAt && !review.denialClosedAt, "This denial is no longer open.");
          const reason = note(input.reason);
          const logged = await message(reviewer, `Revision ${review.version} effect denial acknowledged. ${reason}`,
            { audit: "denial_acknowledged", version: review.version });
          review.denialClosedAt = logged.createdAt;
          break;
        }
        default:
          throw new ReviewError(400, "Unknown review command.");
      }
    },

    async project() {
      const current = await state();
      const draft = current.artifacts.find((artifact) => artifact.id === proposalId);
      const approvals = new Map(current.approvals.map((approval) => [approval.id, approval]));
      const revisions = local.reviews.map((review) => {
        const generated = current.artifacts.find((artifact) => artifact.id === review.draftId);
        const { content, createdAt } = draft.versions.find((version) => version.version === review.version);
        return {
          version: review.version, requirement: review.requirement, content, createdAt,
          source: review.source, reviewer: participants[review.reviewer].displayName,
          author: participants.writer.displayName, runId: generated.provenance.runId,
          artifactApproval: approvals.get(review.artifactApprovalId),
          effectApproval: approvals.get(review.effectApprovalId),
          ...(review.deniedAt && { deniedAt: review.deniedAt }),
        };
      });
      const evidence = current.artifacts.find((artifact) => artifact.id === local.evidenceId);
      const timeline = (await events()).map(({ id, type, occurredAt, actorId, payload }) => {
        const message = current.messages.find((item) => item.id === payload.messageId);
        const approval = approvals.get(payload.approvalId);
        const target = approval && local.reviews.find((review) =>
          review.artifactApprovalId === approval.id || review.effectApprovalId === approval.id);
        return {
          id, type: message?.metadata?.audit ?? type, at: occurredAt,
          actor: current.participants.find((item) => item.id === actorId)?.displayName ?? "Room",
          detail: message?.content ?? (target
            ? `${approval.targetType === "artifact" ? "Draft" : "Local effect"} · revision ${target.version}${approval.comment ? ` · ${approval.comment}` : ""}`
            : undefined),
        };
      });
      return {
        caseId: id, roomId: current.room.id, title: current.room.title, goal: current.room.goal,
        requirement: { label: scenario.requirement, min: scenario.min, max: scenario.max, suggested: scenario.suggested },
        policy: scenario.policy, source: local.source, artifactId: proposalId, revisions,
        effects: local.effects, timeline,
        operations: operations({ local, approvals, owner: revisions.at(-1).reviewer, now: clock().getTime() }),
        handoff: {
          audience: "Members of this Room", attribution: participants.researcher.displayName,
          sharedMemory: scenario.memory, privateScope: "Researcher's private working note",
          preview: local.source.withdrawnAt ? null : evidence.versions[0].content,
          shared: local.handoff,
        },
      };
    },
  };
}

export function createReviewApp(filename, { clock = () => new Date() } = {}) {
  const store = openStore(filename, tenantId);
  function scenarioFor(id) {
    const scenario = getScenario(id);
    if (!scenario) throw new ReviewError(404, "Case not found.");
    return scenario;
  }

  return {
    async get(id) {
      const scenario = scenarioFor(id);
      let snapshot = await store.load(id);
      if (snapshot.revision === 0) {
        const instance = openCase(snapshot, id, scenario, clock);
        await instance.seed();
        try {
          snapshot.revision = store.commit(id, snapshot);
        } catch (error) {
          if (error.statusCode !== 409) throw error;
          snapshot = await store.load(id);
        }
      }
      return { revision: snapshot.revision, ...await openCase(snapshot, id, scenario, clock).project() };
    },
    async command(id, expectedRevision, input) {
      const scenario = scenarioFor(id);
      const snapshot = await store.load(id);
      if (snapshot.revision === 0 || snapshot.revision !== expectedRevision) throw store.conflict();
      requireCondition(snapshot.revision < 200, "This example database reached its case limit.", 409);
      const instance = openCase(snapshot, id, scenario, clock);
      await instance.apply(input);
      const view = await instance.project();
      return { revision: store.commit(id, snapshot), ...view };
    },
    async receipt(id) {
      const view = await this.get(id);
      return {
        schemaVersion: 1, roomId: view.roomId, artifactId: view.artifactId,
        decisions: view.revisions.flatMap((revision) =>
          [revision.artifactApproval, revision.effectApproval]
            .filter((approval) => approval.status !== "requested")
            .map((approval) => ({
              ...approval, artifactVersion: revision.version, contentDigest: digest(revision.content),
              source: revision.source,
              ...(approval.targetType === "task" && revision.deniedAt &&
                approval.decidedAt === revision.deniedAt && { explicitDenial: true }),
            })),
        ),
        effects: view.effects,
      };
    },
    close: store.close,
  };
}
