import { Buffer } from "node:buffer";
import { AgentPlatError } from "@agentplat/core";

function deny() {
  throw new AgentPlatError("FORBIDDEN", "Private task dispatch denied");
}

function projectMessage({ id, role, content }) {
  return { id, role, content };
}

// The task names specific dependencies in priority order. Message links are
// never traversed because they can point to history outside the task's scope.
function prepareBody(task, required, optional, allowedIds) {
  if (required.some(({ id }) => !allowedIds.has(id))) deny();

  const [request, ...references] = required.map(projectMessage);
  const payload = { taskId: task.id, request, references };
  let body = JSON.stringify(payload);
  let bytes = Buffer.byteLength(body, "utf8");
  if (bytes > task.maxBytes) {
    throw new AgentPlatError(
      "VALIDATION_ERROR",
      "Required task context exceeds the byte limit",
    );
  }

  for (const message of optional) {
    if (!allowedIds.has(message.id)) continue;
    references.push(projectMessage(message));
    const candidate = JSON.stringify(payload);
    const candidateBytes = Buffer.byteLength(candidate, "utf8");
    if (candidateBytes > task.maxBytes) {
      references.pop();
      continue;
    }
    body = candidate;
    bytes = candidateBytes;
  }

  return { body, bytes, included: 1 + references.length };
}

// All inputs and callbacks here belong to the trusted host. Each destination
// receives only its serialized request and has no Room reader or runtime state.
export async function runPrivateTask(host, access, conversationId, hostTask) {
  const task = structuredClone(hostTask);
  if (
    !Number.isSafeInteger(task.maxBytes) ||
    task.maxBytes <= 0 ||
    !["inference", "delegation"].includes(task.route)
  ) {
    throw new AgentPlatError("VALIDATION_ERROR", "Invalid private task policy");
  }
  const requiredReferences = [...new Set(task.requiredReferences)].filter(
    (id) => id !== task.requestId,
  );
  const requiredIds = new Set([task.requestId, ...requiredReferences]);
  const optionalIds = [...new Set(task.optionalReferences)].filter(
    (id) => !requiredIds.has(id),
  );

  return host.conversations.execute(
    access,
    conversationId,
    {
      agentId: task.agentId,
      replyTo: task.requestId,
      references: requiredReferences,
    },
    async (context) => {
      const messages = new Map(
        context.messages.map((message) => [message.id, message]),
      );
      const lookup = (id) => messages.get(id) ?? deny();
      const required = [...requiredIds].map(lookup);
      const optional = optionalIds.map(lookup);
      if (required[0].role !== "human") deny();

      async function dispatch(destination) {
        // Use current, destination-specific authorization on every attempt.
        const allowedIds = await host.authorizeDispatch({
          access: context.access,
          conversationId: context.conversationId,
          taskId: task.id,
          destination,
        });
        if (!allowedIds) deny();
        const { body, bytes, included } = prepareBody(
          task,
          required,
          optional,
          allowedIds,
        );

        host.recordOmissions({
          destination,
          includedMessages: included,
          omittedMessages: context.messages.length - included,
          payloadBytes: bytes,
          maxBytes: task.maxBytes,
        });
        return host.send[destination](body);
      }

      const initialDestination =
        task.route === "delegation" ? "delegate" : "primary";
      let result = await dispatch(initialDestination);
      if (initialDestination === "primary" && result.status === "unavailable") {
        result = await dispatch("substitute");
      }
      if (result.status !== "completed") {
        throw new Error("Private task destination did not complete");
      }
      return result.content;
    },
  );
}
