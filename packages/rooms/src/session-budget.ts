import { eventRecordDigestV1 } from "@agentplat/events";
import { priceModelUsage, type ModelTokenPrice } from "@agentplat/model";
import type {
  SessionAttemptBudget,
  SessionAttemptContext,
} from "@agentplat/sessions";
import type { RoomPlannerUsage } from "./room-planner-contracts.js";
import type { SharedBudgetServiceV1 } from "./shared-budgets.js";

/** Compose an ephemeral session with the same shared cost ledger as Room and workflow calls. */
export function createSessionSharedBudgetV1<Context>(options: {
  service: SharedBudgetServiceV1<Context>;
  context(attempt: SessionAttemptContext): Context | Promise<Context>;
  accountId: string;
  category: string;
  /** The host supplies a cost bound for the effective provider request. */
  maximumMicros(attempt: SessionAttemptContext): number;
  /** Supply the effective USD rates, including rates for any reported cache usage. */
  price(
    attempt: SessionAttemptContext,
    reportedModel?: string,
  ): ModelTokenPrice | undefined;
  /** The claim lease should cover the expected provider call duration. */
  leaseMs?: number;
}): SessionAttemptBudget {
  return {
    async admit(attempt) {
      const { service, accountId, category, leaseMs } = options;
      const {
        sessionId,
        attemptId,
        tenant: { tenantId },
      } = attempt;
      const context = await options.context(attempt);
      const operationId = `session:${await eventRecordDigestV1({ sessionId, attemptId })}`;
      const admission = await service.admit(
        context,
        {
          accountId,
          operationId,
          currency: "USD",
          category,
          maximumMicros: options.maximumMicros(attempt),
          reference: operationId,
          ...(leaseMs === undefined ? {} : { leaseMs }),
        },
        tenantId,
      );
      if (!admission.admitted) return admission;
      const { reservation } = admission;
      return {
        admitted: true,
        async assertCurrent() {
          await service.assertCurrent(context, reservation);
        },
        async finalize(completion) {
          let actual: RoomPlannerUsage | undefined;
          try {
            const usage = completion?.usage;
            if (usage) {
              const price = options.price(attempt, completion.model);
              if (price) {
                let costMicros: number | undefined;
                try {
                  costMicros = priceModelUsage(usage, price);
                } catch (error) {
                  if (!(error instanceof RangeError)) throw error;
                }
                if (costMicros !== undefined)
                  actual = {
                    costMicros,
                    inputTokens: usage.inputTokens!,
                    outputTokens: usage.outputTokens!,
                  };
              }
            }
            if (actual) {
              await service.settle(context, reservation, actual);
              return;
            }
          } catch (error) {
            await service.uncertain(context, reservation);
            throw error;
          }
          await service.uncertain(context, reservation);
        },
      };
    },
  };
}
