import { AgentPlatError } from "@agentplat/core";
import { AuthContextTenantResolver, hasPermission } from "@agentplat/auth";

const resolver = new AuthContextTenantResolver();
const forbidden = () =>
  new AgentPlatError(
    "FORBIDDEN",
    "The operation is outside the assigned Room permissions",
  );

/** A synthetic host policy for one Room, with tenant-local participant bindings. */
export function enterprisePolicy({
  identity,
  rooms,
  tenantId,
  roomId,
  bindings,
  commitDecision,
}) {
  const roomPath = `/rooms/${roomId}`;
  // The host serializes admission and revocation for each scoped approval.
  // Only an explicit acknowledgement can authorize a protected effect.
  async function commit(entry) {
    const receipt = await commitDecision({ tenantId, roomId, ...entry });
    if (receipt?.recorded !== true) throw new Error("Decision not confirmed");
    return receipt;
  }

  async function grantFor(tenant, approvalId) {
    const state = await rooms.getRoomState(tenant, roomId);
    const grant = state.approvals.find(({ id }) => id === approvalId);
    if (!grant)
      throw new AgentPlatError("NOT_FOUND", "Approval not found in this Room");
    return grant;
  }

  async function principal(request) {
    const authRequest = {
      headers: Object.fromEntries(request.headers),
      method: request.method,
      path: new URL(request.url).pathname,
    };
    const context = await identity.authenticate(authRequest);
    const tenant = await resolver.resolveTenant(context, authRequest);
    const participant = bindings.get(context.userId);
    if (tenant.tenantId !== tenantId || !participant) throw forbidden();
    tenant.actor.actorId = participant;
    return {
      context,
      tenant,
      path: authRequest.path,
      method: authRequest.method,
    };
  }

  function requirePermission(context, permission, type) {
    if (
      !hasPermission(context, permission) ||
      (type && context.userType !== type)
    ) {
      throw forbidden();
    }
  }

  return {
    async auth(request) {
      const { context, tenant, path, method } = await principal(request);
      if (method === "POST" && path === `${roomPath}/approvals`) {
        requirePermission(context, "approval.request");
      } else if (
        method === "GET" &&
        (path === roomPath ||
          path === `${roomPath}/messages` ||
          (/^\/rooms\/[^/]+\/messages\/[^/]+$/.test(path) &&
            path.startsWith(`${roomPath}/`)) ||
          (/^\/rooms\/[^/]+\/execution-sessions\/[^/]+(?:\/events)?$/.test(
            path,
          ) &&
            path.startsWith(`${roomPath}/`)))
      ) {
        requirePermission(context, "room.read");
      } else if (
        method === "POST" &&
        /^\/rooms\/[^/]+\/execution-sessions\/[^/]+\/interventions$/.test(
          path,
        ) &&
        path.startsWith(`${roomPath}/`)
      ) {
        requirePermission(context, "run.intervene", "HUMAN");
      } else {
        const decision =
          /^\/approvals\/([^/]+)\/(approve|reject|request-revision|expire)$/.exec(
            path,
          );
        if (method !== "POST" || !decision) throw forbidden();
        const expiry = decision[2] === "expire";
        requirePermission(
          context,
          expiry ? "approval.expire" : "approval.resolve",
          expiry ? "MACHINE" : "HUMAN",
        );
        const grant = await grantFor(
          tenant.tenantId,
          decodeURIComponent(decision[1]),
        );
        if (!expiry && grant.requestedBy === tenant.actor.actorId)
          throw forbidden();
      }
      return tenant;
    },

    // Application administrative operation. The historical Room approval stays
    // available for audit, and subsequent checkpoints deny the revoked grant.
    async revoke(request, approvalId) {
      const { context, tenant } = await principal(request);
      requirePermission(context, "approval.revoke", "HUMAN");
      const grant = await grantFor(tenant.tenantId, approvalId);
      if (grant.status !== "approved") {
        throw new AgentPlatError(
          "CONFLICT",
          "Only approved grants can be revoked",
        );
      }
      await commit({
        kind: "revocation",
        approvalId,
        actorId: tenant.actor.actorId,
      });
    },

    async runProtected(taskId, approvalId, effect) {
      return rooms.runTask(tenantId, roomId, taskId, {
        async onCheckpoint({ checkpoint, run, task, payload }) {
          if (checkpoint !== "pre_action") return { allowed: true };
          const grant = await grantFor(tenantId, approvalId);
          const eligible =
            grant.status === "approved" &&
            grant.targetType === "task" &&
            grant.targetId === task.id &&
            grant.action === `task.run.${task.actionLevel}` &&
            (!grant.expiresAt || Date.parse(grant.expiresAt) > Date.now()) &&
            payload?.operation === effect;
          const receipt = await commit({
            kind: "pre_action",
            approvalId,
            runId: run.id,
            taskId: task.id,
            eligible,
          });
          const allowed = eligible && receipt.allowed === true;
          return allowed
            ? { allowed }
            : { allowed, reason: "Effect denied by host policy" };
        },
      });
    },
  };
}
