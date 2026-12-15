import { AgentPlatError } from "@agentplat/core";
import type { RequestRunInterventionInput } from "@agentplat/rooms";

export const DEFAULT_TENANT_HEADER = "X-Agentplat-Tenant-Id";

const text = { type: "string" } as const;
const identifier = { ...text, minLength: 1 } as const;
const timestamp = { ...text, format: "date-time" } as const;
const checkpoint = {
  ...text,
  enum: ["pre_step", "pre_action", "post_output"],
} as const;
export const executionSequence = {
  type: "integer",
  minimum: 0,
  maximum: Number.MAX_SAFE_INTEGER,
} as const;
export const interventionFields = {
  operationId: identifier,
  instruction: identifier,
  checkpoint,
  expectedRevision: executionSequence,
} as const;
export const messageQuery = {
  limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
  threadId: { ...identifier, maxLength: 1024 },
  rootsOnly: { type: "boolean", default: false },
  cursor: {
    ...identifier,
    maxLength: 16000,
    description:
      "Pass nextCursor unchanged as a query value with the same Room and filters.",
  },
} as const;

type IntegerSchema = { minimum: number; maximum: number };

function validInteger(value: unknown, schema: IntegerSchema): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= schema.minimum &&
    value <= schema.maximum
  );
}

export function readInteger(
  raw: string | undefined,
  schema: IntegerSchema,
  field: string,
): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!/^-?\d+$/.test(raw) || !validInteger(value, schema)) {
    throw new AgentPlatError("VALIDATION_ERROR", `Invalid ${field}`);
  }
  return value;
}

type InterventionBody = Pick<
  RequestRunInterventionInput,
  keyof typeof interventionFields
> & { requestedByParticipantId?: string };

export function parseIntervention(
  input: Record<string, unknown>,
): InterventionBody {
  const fields = interventionFields;
  const checkpoint = fields.checkpoint.enum.find(
    (value) => value === input.checkpoint,
  );
  if (
    typeof input.operationId !== "string" ||
    input.operationId.trim().length < fields.operationId.minLength ||
    typeof input.instruction !== "string" ||
    input.instruction.trim().length < fields.instruction.minLength ||
    checkpoint === undefined ||
    !validInteger(input.expectedRevision, fields.expectedRevision)
  ) {
    throw new AgentPlatError(
      "VALIDATION_ERROR",
      "Invalid execution intervention",
    );
  }
  return {
    operationId: input.operationId,
    instruction: input.instruction,
    checkpoint,
    expectedRevision: input.expectedRevision,
  };
}

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const array = (items: object) => ({ type: "array", items });
const record = (
  properties: Record<string, object>,
  required = Object.keys(properties),
) => ({ type: "object", properties, required });
const json = (schema: object) => ({ "application/json": { schema } });
const envelope = (data: object) => json(record({ data }));
const pathParam = (name: string) => ({
  name,
  in: "path",
  required: true,
  schema: identifier,
});
const queryParam = (name: string, schema: object) => ({
  name,
  in: "query",
  schema,
});
const room = pathParam("roomId");
const session = pathParam("sessionId");
const sessionPath = "/rooms/{roomId}/execution-sessions/{sessionId}";
const messagePath = "/rooms/{roomId}/messages";

const errorResponse = { $ref: "#/components/responses/Error" };
// Errors can also occur before SSE headers are committed.
export const errorResponses = {
  400: errorResponse,
  401: errorResponse,
  403: errorResponse,
  404: errorResponse,
  409: errorResponse,
  422: errorResponse,
  500: errorResponse,
  502: errorResponse,
} as const;

const operation = (
  operationId: string,
  parameters: object[],
  data: object,
  status = 200,
) => ({
  operationId,
  parameters,
  responses: {
    [status]: { description: "Success", content: envelope(data) },
    ...errorResponses,
  },
});

/** Describe the covered message reads and execution routes enabled in a Rooms HTTP profile.
 * The local document describes the default tenant header and the enterprise document
 * describes the reference bearer integration. Hosts using different auth update securitySchemes.
 */
export function createRoomsOpenApi(
  options: {
    profile?: "local" | "enterprise";
    conversations?: boolean;
    execution?: boolean;
    executionEventStream?: boolean;
  } = {},
) {
  const enterprise = options.profile === "enterprise";
  const security = enterprise
    ? { type: "http", scheme: "bearer" }
    : { type: "apiKey", in: "header", name: DEFAULT_TENANT_HEADER };
  const requester = "requestedByParticipantId";
  const interventionBody = {
    ...interventionFields,
    ...(!enterprise && { [requester]: identifier }),
  };
  const after = queryParam("after", {
    ...executionSequence,
    default: 0,
    description:
      "Exclusive sequence. Pass the last observed sequence to resume event reads.",
  });
  const eventType = {
    ...text,
    enum: [
      "session_opened",
      "intervention_requested",
      "intervention_claimed",
      "intervention_applied",
      "intervention_rejected",
      "session_reconciled",
    ],
  };

  return {
    openapi: "3.1.0",
    info: {
      title: `AgentPlat Rooms HTTP (${options.profile ?? "local"})`,
      version: "1.0.0",
      description:
        "Partial contract for native message reads and execution intervention/replay.",
    },
    security: [{ roomsIdentity: [] }],
    paths: {
      ...(options.conversations && {
        [messagePath]: {
          get: operation(
            "listMessages",
            [
              room,
              ...Object.entries(messageQuery).map(([name, schema]) =>
                queryParam(name, schema),
              ),
            ],
            ref("MessagePage"),
          ),
        },
        [`${messagePath}/{messageId}`]: {
          get: operation(
            "getMessage",
            [room, pathParam("messageId")],
            ref("Message"),
          ),
        },
      }),
      ...(options.execution && {
        [sessionPath]: {
          get: operation(
            "getExecutionSession",
            [room, session],
            ref("ExecutionSession"),
          ),
        },
        [`${sessionPath}/interventions`]: {
          post: {
            ...operation(
              "requestIntervention",
              [room, session],
              ref("ExecutionSession"),
              202,
            ),
            requestBody: {
              required: true,
              content: json(record(interventionBody)),
            },
          },
        },
        [`${sessionPath}/events`]: {
          get: operation(
            "listExecutionEvents",
            [room, session, after],
            array(ref("ExecutionEvent")),
          ),
        },
        ...(options.executionEventStream && {
          [`${sessionPath}/events/stream`]: {
            get: {
              operationId: "streamExecutionEvents",
              parameters: [room, session, after],
              responses: {
                200: {
                  description:
                    "Server-sent events using the AgentPlat StreamEvent envelope.",
                  content: { "text/event-stream": { schema: text } },
                },
                ...errorResponses,
              },
            },
          },
        }),
      }),
    },
    components: {
      securitySchemes: { roomsIdentity: security },
      responses: {
        Error: {
          description: "AgentPlat error",
          content: json(
            record({
              error: record({ code: text, message: text, details: {} }, [
                "code",
                "message",
              ]),
            }),
          ),
        },
      },
      schemas: {
        Message: record(
          {
            id: identifier,
            tenantId: identifier,
            roomId: identifier,
            createdAt: timestamp,
            role: { ...text, enum: ["human", "agent", "system", "tool"] },
            content: text,
            authorParticipantId: identifier,
            targetParticipantId: identifier,
            threadId: identifier,
            replyToMessageId: identifier,
            metadata: { type: "object" },
          },
          ["id", "tenantId", "roomId", "createdAt", "role", "content"],
        ),
        MessagePage: record(
          {
            messages: array(ref("Message")),
            hasMore: { type: "boolean" },
            nextCursor: messageQuery.cursor,
          },
          ["messages", "hasMore"],
        ),
        ExecutionSession: record(
          {
            tenantId: identifier,
            roomId: identifier,
            sessionId: identifier,
            runId: identifier,
            taskId: identifier,
            participantId: identifier,
            agentRevisionId: identifier,
            agentRevisionDigest: text,
            predecessorSessionId: identifier,
            revision: executionSequence,
            status: {
              ...text,
              enum: ["active", "paused", "completed", "failed", "canceled"],
            },
            interventions: array(ref("Intervention")),
            events: array(ref("ExecutionEvent")),
            createdAt: timestamp,
            updatedAt: timestamp,
          },
          [
            "tenantId",
            "roomId",
            "sessionId",
            "runId",
            "taskId",
            "participantId",
            "revision",
            "status",
            "interventions",
            "events",
            "createdAt",
            "updatedAt",
          ],
        ),
        Intervention: record(
          {
            operationId: identifier,
            requestedByParticipantId: identifier,
            instruction: text,
            checkpoint,
            status: {
              ...text,
              enum: ["pending", "dispatching", "applied", "rejected"],
            },
            attempts: executionSequence,
            requestedAt: timestamp,
            resolvedAt: timestamp,
            dispatchToken: text,
            dispatchLeaseExpiresAt: timestamp,
            resolutionReason: text,
          },
          [
            "operationId",
            "requestedByParticipantId",
            "instruction",
            "checkpoint",
            "status",
            "attempts",
            "requestedAt",
          ],
        ),
        ExecutionEvent: record(
          {
            sequence: { ...executionSequence, minimum: 1 },
            type: eventType,
            operationId: identifier,
            checkpoint,
            occurredAt: timestamp,
          },
          ["sequence", "type", "occurredAt"],
        ),
      },
    },
  };
}
