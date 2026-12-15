import { TrustValidationError } from "./canonical.js";
import type { EvidenceTrustReducerOptionsV1 } from "./types.js";
import { assertExactKeys, assertTrustDigest } from "./validation.js";

export function normalizeReducerOptions(
  options: EvidenceTrustReducerOptionsV1,
): EvidenceTrustReducerOptionsV1 {
  if (!options || typeof options !== "object" || Array.isArray(options))
    throw new TrustValidationError("reducer options are invalid");
  assertExactKeys(
    options,
    [
      "verifiedMeshAdmissionVerifierRegistry",
      "currentContentResolverBindingDigest",
      "causalAuthorityVerifierRegistry",
    ].filter((key) => key in options),
    "reducer options",
  );
  const registry = options.verifiedMeshAdmissionVerifierRegistry;
  if (registry !== undefined) {
    assertExactKeys(registry, ["resolve"], "mesh admission verifier registry");
    if (typeof registry.resolve !== "function")
      throw new TrustValidationError(
        "mesh admission verifier registry is invalid",
      );
  }
  const causalRegistry = options.causalAuthorityVerifierRegistry;
  if (causalRegistry !== undefined) {
    assertExactKeys(
      causalRegistry,
      ["resolve"],
      "causal authority verifier registry",
    );
    if (typeof causalRegistry.resolve !== "function")
      throw new TrustValidationError(
        "causal authority verifier registry is invalid",
      );
  }
  if (
    options.currentContentResolverBindingDigest !== undefined &&
    options.currentContentResolverBindingDigest !== null
  )
    assertTrustDigest(
      options.currentContentResolverBindingDigest,
      "currentContentResolverBindingDigest",
    );
  const checkedRegistry =
    registry as EvidenceTrustReducerOptionsV1["verifiedMeshAdmissionVerifierRegistry"];
  const checkedCausalRegistry =
    causalRegistry as EvidenceTrustReducerOptionsV1["causalAuthorityVerifierRegistry"];
  return Object.freeze({
    ...(checkedRegistry
      ? {
          verifiedMeshAdmissionVerifierRegistry: Object.freeze({
            resolve: checkedRegistry.resolve.bind(checkedRegistry),
          }),
        }
      : {}),
    ...(options.currentContentResolverBindingDigest !== undefined
      ? {
          currentContentResolverBindingDigest:
            options.currentContentResolverBindingDigest,
        }
      : {}),
    ...(options.causalAuthorityVerifierRegistry !== undefined
      ? {
          causalAuthorityVerifierRegistry: Object.freeze({
            resolve: checkedCausalRegistry!.resolve.bind(checkedCausalRegistry),
          }),
        }
      : {}),
  }) as unknown as EvidenceTrustReducerOptionsV1;
}

export function resolveVerifiedMeshAdmissionVerifierV1(
  registry: NonNullable<
    EvidenceTrustReducerOptionsV1["verifiedMeshAdmissionVerifierRegistry"]
  >,
  bindingDigest: string,
) {
  const verifier = registry.resolve(bindingDigest);
  if (verifier === null) return null;
  assertExactKeys(
    verifier,
    ["verifierBindingDigest", "upstreamBindingDigest", "verify"],
    "mesh admission verifier",
  );
  assertTrustDigest(verifier.verifierBindingDigest, "verifierBindingDigest");
  assertTrustDigest(verifier.upstreamBindingDigest, "upstreamBindingDigest");
  if (typeof verifier.verify !== "function")
    throw new TrustValidationError("mesh admission verifier is invalid");
  return Object.freeze({
    verifierBindingDigest: verifier.verifierBindingDigest,
    upstreamBindingDigest: verifier.upstreamBindingDigest,
    verify: verifier.verify.bind(verifier),
  });
}

export function resolveEvidenceCausalAuthorityVerifierV1(
  registry: NonNullable<
    EvidenceTrustReducerOptionsV1["causalAuthorityVerifierRegistry"]
  >,
  bindingDigest: string,
) {
  const verifier = registry.resolve(bindingDigest);
  if (verifier === null) return null;
  assertExactKeys(
    verifier,
    [
      "authorityBindingDigest",
      "policyDigest",
      "upstreamBindingDigest",
      "verify",
    ],
    "causal authority verifier",
  );
  assertTrustDigest(verifier.authorityBindingDigest, "authorityBindingDigest");
  assertTrustDigest(verifier.policyDigest, "policyDigest");
  assertTrustDigest(verifier.upstreamBindingDigest, "upstreamBindingDigest");
  if (typeof verifier.verify !== "function")
    throw new TrustValidationError("causal authority verifier is invalid");
  return Object.freeze({
    authorityBindingDigest: verifier.authorityBindingDigest,
    policyDigest: verifier.policyDigest,
    upstreamBindingDigest: verifier.upstreamBindingDigest,
    verify: verifier.verify.bind(verifier),
  });
}
