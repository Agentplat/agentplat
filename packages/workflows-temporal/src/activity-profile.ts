import type { ActivityOptions } from "@temporalio/workflow";

import type { TemporalActivityRetryProfileV1 } from "./contracts.js";

export function activityOptions(
  profile: TemporalActivityRetryProfileV1 | undefined,
): ActivityOptions {
  if (profile === undefined)
    return { startToCloseTimeout: "10 minutes", retry: { maximumAttempts: 5 } };
  const positiveInteger = (value: number) =>
    Number.isSafeInteger(value) && value > 0;
  if (
    profile?.schemaVersion !== 1 ||
    !positiveInteger(profile.startToCloseTimeoutMs) ||
    !positiveInteger(profile.maximumAttempts) ||
    profile.maximumAttempts > 2_147_483_647 ||
    [
      profile.scheduleToCloseTimeoutMs,
      profile.initialIntervalMs,
      profile.maximumIntervalMs,
    ].some((value) => value !== undefined && !positiveInteger(value)) ||
    (profile.maximumIntervalMs !== undefined &&
      profile.maximumIntervalMs < (profile.initialIntervalMs ?? 1_000)) ||
    (profile.backoffCoefficient !== undefined &&
      (!Number.isFinite(profile.backoffCoefficient) ||
        profile.backoffCoefficient < 1)) ||
    (profile.nonRetryableErrorTypes !== undefined &&
      (!Array.isArray(profile.nonRetryableErrorTypes) ||
        profile.nonRetryableErrorTypes.some(
          (type) => typeof type !== "string" || type.trim().length === 0,
        )))
  )
    throw new TypeError("temporal_workflow_activityRetryProfile_invalid");
  return {
    startToCloseTimeout: profile.startToCloseTimeoutMs,
    scheduleToCloseTimeout: profile.scheduleToCloseTimeoutMs,
    retry: {
      maximumAttempts: profile.maximumAttempts,
      initialInterval: profile.initialIntervalMs,
      maximumInterval: profile.maximumIntervalMs,
      backoffCoefficient: profile.backoffCoefficient,
      nonRetryableErrorTypes: profile.nonRetryableErrorTypes?.slice(),
    },
  };
}
