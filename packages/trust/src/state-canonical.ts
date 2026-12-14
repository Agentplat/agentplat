import { TrustValidationError } from "./canonical.js";

export const stateCanonicalLimits = (maximumBytes: number) => ({
  maximumBytes,
  maximumDepth: 64,
  maximumNodes: 100_000,
  maximumKeysPerObject: 256,
  maximumItemsPerArray: 100_000,
});
export const compareUnicode = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;
export function assertCanonicalOrder(
  values: readonly string[],
  label: string,
): void {
  if (
    values.some(
      (value, index) =>
        index > 0 && compareUnicode(values[index - 1], value) >= 0,
    )
  )
    throw new TrustValidationError(
      `${label} must be canonically ordered and unique`,
    );
}
