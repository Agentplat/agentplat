import { TrustValidationError } from "./canonical.js";
import type { EvidenceTrustInputV1 } from "./types.js";
import {
  assertExactKeys,
  assertIdentifier,
  assertSafeInteger,
  assertTrustDigest,
} from "./validation.js";

export function validateInputShape(input: unknown): EvidenceTrustInputV1 {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new TrustValidationError("reducer input is invalid");
  const candidate = input as Record<string, unknown>;
  if (candidate.kind === "record_admitted")
    assertExactKeys(
      candidate,
      [
        "schemaVersion",
        "kind",
        "record",
        "origin",
        "originBindingDigest",
        "originVerifierBindingDigest",
        "originProofDigest",
        "effectiveAtLogicalMs",
        "logicalTimeMs",
      ],
      "record admission input",
    );
  else if (candidate.kind === "policy_registered")
    assertExactKeys(
      candidate,
      ["schemaVersion", "kind", "policy", "logicalTimeMs"],
      "policy registration input",
    );
  else if (candidate.kind === "dependency_binding_registered")
    assertExactKeys(
      candidate,
      ["schemaVersion", "kind", "binding", "logicalTimeMs"],
      "dependency binding registration input",
    );
  else if (candidate.kind === "causal_authorization_recorded")
    assertExactKeys(
      candidate,
      ["schemaVersion", "kind", "authorization", "logicalTimeMs"],
      "causal authorization input",
    );
  else if (candidate.kind === "fusion_evaluated")
    assertExactKeys(
      candidate,
      ["schemaVersion", "kind", "request", "logicalTimeMs"],
      "fusion evaluation input",
    );
  else if (candidate.kind === "profile_evaluated")
    assertExactKeys(
      candidate,
      [
        "schemaVersion",
        "kind",
        "fusionDecisionId",
        "fusionDecisionDigest",
        "logicalTimeMs",
      ],
      "profile evaluation input",
    );
  else if (candidate.kind === "quarantine_reviewed")
    assertExactKeys(
      candidate,
      [
        "schemaVersion",
        "kind",
        "quarantineKey",
        "quarantineId",
        "fusionDecisionId",
        "fusionDecisionDigest",
        "profileId",
        "profileDigest",
        "logicalTimeMs",
      ],
      "quarantine review input",
    );
  else if (candidate.kind === "content_resolution_recorded")
    assertExactKeys(
      candidate,
      ["schemaVersion", "kind", "resolution", "logicalTimeMs"],
      "content resolution input",
    );
  else if (candidate.kind === "content_resolution_invalidated")
    assertExactKeys(
      candidate,
      ["schemaVersion", "kind", "invalidation", "logicalTimeMs"],
      "content invalidation input",
    );
  else if (candidate.kind === "advance_logical_time")
    assertExactKeys(
      candidate,
      ["schemaVersion", "kind", "logicalTimeMs"],
      "logical time input",
    );
  else throw new TrustValidationError("reducer input kind is invalid");
  if (candidate.schemaVersion !== 1)
    throw new TrustValidationError("reducer input schema is invalid");
  assertSafeInteger(candidate.logicalTimeMs, "logicalTimeMs");
  if (candidate.kind === "record_admitted") {
    assertSafeInteger(candidate.effectiveAtLogicalMs, "effectiveAtLogicalMs");
    if (
      (candidate.effectiveAtLogicalMs as number) >
      (candidate.logicalTimeMs as number)
    )
      throw new TrustValidationError(
        "record effective time follows acceptance",
      );
  }
  if (candidate.kind === "profile_evaluated") {
    assertIdentifier(candidate.fusionDecisionId, "fusionDecisionId");
    assertTrustDigest(candidate.fusionDecisionDigest, "fusionDecisionDigest");
  }
  if (candidate.kind === "quarantine_reviewed") {
    assertTrustDigest(candidate.quarantineKey, "quarantineKey");
    for (const key of [
      "quarantineId",
      "fusionDecisionId",
      "profileId",
    ] as const)
      assertIdentifier(candidate[key], key);
    for (const key of ["fusionDecisionDigest", "profileDigest"] as const)
      assertTrustDigest(candidate[key], key);
  }
  return candidate as unknown as EvidenceTrustInputV1;
}
