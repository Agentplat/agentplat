import type { ToolInvocationContext } from "./index.js";

export function invocationTimeout(
  timeoutMs: number,
  deadlineAtMs?: ToolInvocationContext["deadlineAtMs"],
): number {
  if (deadlineAtMs === undefined) return timeoutMs;
  if (!Number.isSafeInteger(deadlineAtMs))
    throw new RangeError("Invalid tool deadline");
  return Math.max(0, Math.min(timeoutMs, deadlineAtMs - Date.now()));
}
