import {
  ActorRoomConversations,
  InMemoryRoomConversationStore,
} from "@agentplat/rooms";

const roomActions = ["read", "write", "execute"];

function accessKey({ tenantId, roomId, actorId }) {
  return JSON.stringify([tenantId, roomId, actorId]);
}

export async function createFixture({
  recordOmissions = () => {},
  onDispatch,
} = {}) {
  // Synthetic identities stand in for verified sessions and a host-selected Room.
  const access = {
    tenantId: "tenant-a",
    roomId: "reviews",
    actorId: "client-a",
  };
  const otherActors = [
    { ...access, actorId: "client-b" },
    { ...access, actorId: "room-owner" },
    { ...access, tenantId: "tenant-b" },
  ];
  const permissions = new Map(
    [access, ...otherActors].map((actor) => [
      accessKey(actor),
      new Set(roomActions),
    ]),
  );
  const hasPermission = (actor, action) =>
    permissions.get(accessKey(actor))?.has(action);
  let sequence = 0;
  const conversations = new ActorRoomConversations(
    new InMemoryRoomConversationStore(),
    async (actor, action) => hasPermission(actor, action) === true,
    { id: () => `item-${++sequence}` },
  );
  const { id: conversationId } = await conversations.create(access);
  const append = (content, references) =>
    conversations.append(access, conversationId, { content, references });

  const archived = [];
  for (let index = 0; index < 128; index++) {
    archived.push(await append(`ARCHIVE_MARKER_${index}`));
  }
  const current = await append("CURRENT_SOURCE: café batch 4", [
    archived[0].id,
  ]);
  const oversized = await append(`OVERSIZE_MARKER ${"界".repeat(300)}`);
  const shared = await append("SHARED_NOTE: use the revised label");
  const primaryOnly = await append("PRIMARY_ONLY: preparation detail");
  const substituteOnly = await append("SUBSTITUTE_ONLY: substitute detail");
  const delegateOnly = await append("DELEGATE_ONLY: review detail");
  const request = await append('Summarize the current batch for "review".', [
    current.id,
    archived[0].id,
  ]);
  const unrelated = await append("RECENT_UNRELATED: another task");

  const foreign = [];
  for (const [index, actor] of otherActors.entries()) {
    const { id } = await conversations.create(actor);
    const marker = `OTHER_AUDIENCE_${index}`;
    const { id: messageId } = await conversations.append(actor, id, {
      content: marker,
    });
    foreign.push({ access: actor, conversationId: id, messageId });
  }

  const inferenceTask = {
    id: "batch-summary",
    route: "inference",
    agentId: "summary-agent",
    requestId: request.id,
    requiredReferences: [current.id],
    optionalReferences: [
      oversized.id,
      primaryOnly.id,
      substituteOnly.id,
      delegateOnly.id,
      shared.id,
    ],
    maxBytes: 420,
  };
  const delegationTask = {
    ...inferenceTask,
    id: "batch-review",
    route: "delegation",
    agentId: "review-agent",
  };
  // Read access to old and recent unrelated messages does not make them task inputs.
  const commonGrants = [
    ...archived,
    unrelated,
    request,
    current,
    oversized,
    shared,
  ].map(({ id }) => id);
  const grants = {
    primary: new Set([...commonGrants, primaryOnly.id]),
    substitute: new Set([...commonGrants, substituteOnly.id]),
    delegate: new Set([...commonGrants, delegateOnly.id]),
  };

  async function authorizeDispatch({
    access: actor,
    conversationId: id,
    taskId,
    destination,
  }) {
    const expectedTaskId =
      destination === "delegate" ? delegationTask.id : inferenceTask.id;
    if (
      accessKey(actor) !== accessKey(access) ||
      id !== conversationId ||
      taskId !== expectedTaskId ||
      !roomActions.every((action) => hasPermission(actor, action))
    )
      return undefined;
    return grants[destination];
  }

  async function dispatch(destination, body) {
    const result = await onDispatch?.(destination, body);
    return (
      result ??
      (destination === "primary"
        ? { status: "unavailable" }
        : { status: "completed", content: "Synthetic task completed." })
    );
  }

  const host = {
    conversations,
    authorizeDispatch,
    recordOmissions,
    send: {
      primary: (body) => dispatch("primary", body),
      substitute: (body) => dispatch("substitute", body),
      delegate: (body) => dispatch("delegate", body),
    },
  };

  return {
    host,
    access,
    conversationId,
    inferenceTask,
    delegationTask,
    grants,
    foreign,
    actorPermissions: permissions.get(accessKey(access)),
    messages: {
      current,
      request,
      shared,
      primaryOnly,
      substituteOnly,
      delegateOnly,
    },
  };
}
