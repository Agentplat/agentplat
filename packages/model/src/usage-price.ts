import type { ModelUsage } from "./index.js";

/** Host-supplied, effective prices in integer USD micros per million tokens. */
export interface ModelTokenPrice {
  inputMicrosPerMillion: number;
  outputMicrosPerMillion: number;
  cachedInputMicrosPerMillion?: number;
  cacheCreationInputMicrosPerMillion?: number;
}

function count(value: number | undefined, field: string): bigint {
  if (value === undefined || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`Missing or invalid ${field}`);
  }
  return BigInt(value);
}

/** Price one reported call using its effective token rates, rounding up to one USD micro. */
export function priceModelUsage(
  usage: ModelUsage,
  price: ModelTokenPrice,
): number {
  const input = count(usage.inputTokens, "inputTokens");
  const output = count(usage.outputTokens, "outputTokens");
  const cached = count(
    usage.cachedInputTokens === undefined ? 0 : usage.cachedInputTokens,
    "cachedInputTokens",
  );
  const created = count(
    usage.cacheCreationInputTokens === undefined
      ? 0
      : usage.cacheCreationInputTokens,
    "cacheCreationInputTokens",
  );
  if (cached + created > input)
    throw new RangeError("Cache counts exceed inputTokens");
  const inputRate = count(price.inputMicrosPerMillion, "inputMicrosPerMillion");
  const outputRate = count(
    price.outputMicrosPerMillion,
    "outputMicrosPerMillion",
  );
  const cachedCost =
    cached === 0n
      ? 0n
      : cached *
        count(price.cachedInputMicrosPerMillion, "cachedInputMicrosPerMillion");
  const creationCost =
    created === 0n
      ? 0n
      : created *
        count(
          price.cacheCreationInputMicrosPerMillion,
          "cacheCreationInputMicrosPerMillion",
        );
  const raw =
    (input - cached - created) * inputRate +
    output * outputRate +
    cachedCost +
    creationCost;
  const cost = Number((raw + 999_999n) / 1_000_000n);
  if (!Number.isSafeInteger(cost))
    throw new RangeError("Model cost exceeds safe integer range");
  return cost;
}
