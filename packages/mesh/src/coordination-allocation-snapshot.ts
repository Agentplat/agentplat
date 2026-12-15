import type {
  MeshAllocationLimits,
  MeshAllocationState,
} from "./coordination-allocation-contracts.js";
import {
  assertExactKeys,
  assertPlainRecord,
  compareAllocationTimestamps as compareTimestamp,
} from "./coordination-allocation-validation.js";
import { logicalDeadline } from "./coordination-objective-work-time.js";

const rfc3339Pattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

/** Checks the snapshot shape and supplies the records and limits added since its version. */
export function normalizeAllocationSnapshot(
  snapshot: unknown,
  maximumLimits: Readonly<MeshAllocationLimits>,
): { candidate: MeshAllocationState; version: unknown } {
  assertPlainRecord(snapshot, "allocation snapshot");
  const version = (snapshot as { schemaVersion?: unknown }).schemaVersion;
  const legacy = version === 1 || version === 2;
  const legacyV1 = version === 1;
  const legacyV3 = version === 3;
  const legacyV4 = version === 4;
  const legacyV5 = version === 5;
  assertExactKeys(
    snapshot,
    [
      "acceptedBidEvidence",
      "assigneeAuthorities",
      "assignmentResponses",
      "bidHeads",
      "executionHeads",
      "leaseHeads",
      "leaseRenewals",
      "executionRecords",
      "identity",
      "lastLogicalTime",
      "limits",
      "localAssignmentResponses",
      "localBids",
      "localOffers",
      "localAwards",
      "receivedAwards",
      "receivedOffers",
      "reservations",
      "schemaVersion",
      "workAllocations",
      ...(version === 6
        ? [
            "assignmentFenceHeads",
            "leaseVotes",
            "recoveryCertificates",
            "takeoverProposals",
            "witnessAssignments",
          ]
        : []),
    ],
    legacyV1
      ? [
          "acceptedBidEvidence",
          "bidHeads",
          "identity",
          "lastLogicalTime",
          "limits",
          "localOffers",
          "reservations",
          "schemaVersion",
          "workAllocations",
        ]
      : legacy
        ? [
            "acceptedBidEvidence",
            "assignmentResponses",
            "bidHeads",
            "identity",
            "lastLogicalTime",
            "limits",
            "localAwards",
            "localOffers",
            "reservations",
            "schemaVersion",
            "workAllocations",
          ]
        : legacyV3
          ? [
              "acceptedBidEvidence",
              "assigneeAuthorities",
              "assignmentResponses",
              "bidHeads",
              "identity",
              "lastLogicalTime",
              "limits",
              "localAssignmentResponses",
              "localBids",
              "localAwards",
              "localOffers",
              "receivedAwards",
              "receivedOffers",
              "reservations",
              "schemaVersion",
              "workAllocations",
            ]
          : legacyV4
            ? [
                "acceptedBidEvidence",
                "assigneeAuthorities",
                "assignmentResponses",
                "bidHeads",
                "executionHeads",
                "executionRecords",
                "identity",
                "lastLogicalTime",
                "limits",
                "localAssignmentResponses",
                "localBids",
                "localAwards",
                "localOffers",
                "receivedAwards",
                "receivedOffers",
                "reservations",
                "schemaVersion",
                "workAllocations",
              ]
            : legacyV5
              ? [
                  "acceptedBidEvidence",
                  "assigneeAuthorities",
                  "assignmentResponses",
                  "bidHeads",
                  "executionHeads",
                  "executionRecords",
                  "identity",
                  "leaseHeads",
                  "leaseRenewals",
                  "lastLogicalTime",
                  "limits",
                  "localAssignmentResponses",
                  "localBids",
                  "localAwards",
                  "localOffers",
                  "receivedAwards",
                  "receivedOffers",
                  "reservations",
                  "schemaVersion",
                  "workAllocations",
                ]
              : [
                  "acceptedBidEvidence",
                  "assignmentFenceHeads",
                  "assigneeAuthorities",
                  "assignmentResponses",
                  "bidHeads",
                  "executionHeads",
                  "executionRecords",
                  "identity",
                  "leaseHeads",
                  "leaseRenewals",
                  "leaseVotes",
                  "lastLogicalTime",
                  "limits",
                  "localAssignmentResponses",
                  "localBids",
                  "localAwards",
                  "localOffers",
                  "receivedAwards",
                  "receivedOffers",
                  "recoveryCertificates",
                  "reservations",
                  "schemaVersion",
                  "workAllocations",
                  "takeoverProposals",
                  "witnessAssignments",
                ],
  );
  const raw = snapshot as Record<string, unknown>;
  if (
    raw.schemaVersion !== 1 &&
    raw.schemaVersion !== 2 &&
    raw.schemaVersion !== 3 &&
    raw.schemaVersion !== 4 &&
    raw.schemaVersion !== 5 &&
    raw.schemaVersion !== 6
  )
    throw new TypeError("Mesh allocation schema version is unsupported");
  const assigneeRecords = {
    receivedOffers: Object.create(null),
    localBids: Object.create(null),
    receivedAwards: Object.create(null),
    localAssignmentResponses: Object.create(null),
    assigneeAuthorities: Object.create(null),
  };
  const assigneeLimits = {
    maximumReceivedOffers: (raw.limits as MeshAllocationLimits).maximumOffers,
    maximumLocalBids: (raw.limits as MeshAllocationLimits).maximumOffers,
    maximumReceivedAwards: (raw.limits as MeshAllocationLimits).maximumOffers,
    maximumLocalAssignmentResponses: (raw.limits as MeshAllocationLimits)
      .maximumOffers,
    maximumAssignmentAuthorities: (raw.limits as MeshAllocationLimits)
      .maximumOffers,
  };
  const executionRecords = {
    executionRecords: Object.create(null),
    executionHeads: Object.create(null),
    leaseRenewals: Object.create(null),
    leaseHeads: Object.create(null),
  };
  const executionLimits = {
    maximumExecutionHeads: (raw.limits as MeshAllocationLimits).maximumOffers,
    maximumExecutionRecords: (raw.limits as MeshAllocationLimits).maximumOffers,
    maximumExecutionRecordsPerAssignment: Math.min(
      (raw.limits as MeshAllocationLimits).maximumOffers,
      maximumLimits.maximumExecutionRecordsPerAssignment,
    ),
    maximumLeaseRenewals: (raw.limits as MeshAllocationLimits).maximumOffers,
  };
  const candidateV5 = (legacyV1
    ? {
        ...raw,
        schemaVersion: 5,
        localOffers: migrateLegacyOffers(raw.localOffers),
        localAwards: Object.create(null),
        assignmentResponses: Object.create(null),
        ...assigneeRecords,
        ...executionRecords,
        limits: {
          ...(raw.limits as object),
          maximumAwards: (raw.limits as MeshAllocationLimits).maximumOffers,
          maximumAssignmentResponses: (raw.limits as MeshAllocationLimits)
            .maximumOffers,
          ...assigneeLimits,
          ...executionLimits,
        },
      }
    : version === 2
      ? {
          ...raw,
          schemaVersion: 5,
          ...assigneeRecords,
          ...executionRecords,
          limits: {
            ...(raw.limits as object),
            ...assigneeLimits,
            ...executionLimits,
          },
        }
      : version === 3
        ? {
            ...raw,
            schemaVersion: 5,
            ...executionRecords,
            limits: {
              ...(raw.limits as object),
              ...executionLimits,
            },
          }
        : legacyV4
          ? {
              ...raw,
              schemaVersion: 5,
              leaseRenewals: Object.create(null),
              leaseHeads: Object.create(null),
              limits: {
                ...(raw.limits as object),
                maximumLeaseRenewals: Math.min(
                  (raw.limits as MeshAllocationLimits).maximumExecutionRecords,
                  maximumLimits.maximumLeaseRenewals,
                ),
              },
            }
          : raw) as unknown as MeshAllocationState;
  const candidate =
    version === 6
      ? (raw as unknown as MeshAllocationState)
      : ({
          ...candidateV5,
          schemaVersion: 6,
          assignmentFenceHeads: Object.create(null),
          witnessAssignments: Object.create(null),
          takeoverProposals: Object.create(null),
          leaseVotes: Object.create(null),
          recoveryCertificates: Object.create(null),
          limits: {
            ...candidateV5.limits,
            maximumAssignmentFenceHeads: Math.min(
              candidateV5.limits.maximumExecutionHeads,
              maximumLimits.maximumAssignmentFenceHeads,
            ),
            maximumWitnessAssignments: Math.min(
              candidateV5.limits.maximumExecutionHeads,
              maximumLimits.maximumWitnessAssignments,
            ),
            maximumTakeoverProposals: Math.min(
              candidateV5.limits.maximumExecutionRecords,
              maximumLimits.maximumTakeoverProposals,
            ),
            maximumLeaseVotes: Math.min(
              candidateV5.limits.maximumExecutionRecords,
              maximumLimits.maximumLeaseVotes,
            ),
            maximumRecoveryCertificates: Math.min(
              candidateV5.limits.maximumExecutionHeads,
              maximumLimits.maximumRecoveryCertificates,
            ),
          },
        } as MeshAllocationState);
  return { candidate, version };
}

function migrateLegacyOffers(value: unknown): unknown {
  assertPlainRecord(value, "legacy local offers");
  return Object.fromEntries(
    Object.entries(value).map(([key, rawOffer]) => {
      assertPlainRecord(rawOffer, "legacy local offer");
      const createdAt = rawOffer.createdAt;
      const bidDeadlineAt = rawOffer.bidDeadlineAt;
      const bidDeadline = rawOffer.bidDeadline;
      if (
        !Number.isSafeInteger(createdAt) ||
        !Number.isSafeInteger(bidDeadlineAt) ||
        (bidDeadlineAt as number) <= (createdAt as number) ||
        typeof bidDeadline !== "string"
      ) {
        throw new TypeError("Mesh legacy local offer deadline is invalid");
      }
      let validityVerifiedAt = subtractTimestampMilliseconds(
        bidDeadline,
        (bidDeadlineAt as number) - (createdAt as number),
      );
      assertPlainRecord(
        rawOffer.recipientOffers,
        "legacy local offer recipients",
      );
      for (const rawPrepared of Object.values(rawOffer.recipientOffers)) {
        assertPlainRecord(rawPrepared, "legacy prepared offer");
        assertPlainRecord(
          rawPrepared.envelope,
          "legacy prepared offer envelope",
        );
        const sentAt = rawPrepared.envelope.sentAt;
        if (typeof sentAt !== "string")
          throw new TypeError("Mesh legacy local offer deadline is invalid");
        if (compareTimestamp(validityVerifiedAt, sentAt) < 0)
          validityVerifiedAt = sentAt;
      }
      if (
        logicalDeadline(
          bidDeadline,
          validityVerifiedAt,
          createdAt as number,
        ) !== bidDeadlineAt
      )
        throw new TypeError("Mesh legacy local offer deadline is invalid");
      return [
        key,
        {
          ...rawOffer,
          validityVerifiedAt,
        },
      ];
    }),
  );
}

function subtractTimestampMilliseconds(
  timestamp: string,
  milliseconds: number,
): string {
  const match = rfc3339Pattern.exec(timestamp);
  if (!match || !Number.isSafeInteger(milliseconds) || milliseconds < 1)
    throw new TypeError("Mesh legacy local offer deadline is invalid");
  const [
    ,
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
    fractionText = "",
    zone,
    offsetSign,
    offsetHourText,
    offsetMinuteText,
  ] = match;
  const offsetMinutes =
    zone === "Z"
      ? 0
      : (Number(offsetHourText) * 60 + Number(offsetMinuteText)) *
        (offsetSign === "+" ? 1 : -1);
  const wholeMilliseconds =
    Date.UTC(
      Number(yearText),
      Number(monthText) - 1,
      Number(dayText),
      Number(hourText),
      Number(minuteText),
      Number(secondText),
    ) -
    offsetMinutes * 60_000;
  const timestampNanoseconds =
    BigInt(wholeMilliseconds) * 1_000_000n +
    BigInt(fractionText.padEnd(9, "0"));
  const anchorNanoseconds =
    timestampNanoseconds - BigInt(milliseconds) * 1_000_000n;
  if (anchorNanoseconds < 0n)
    throw new TypeError("Mesh legacy local offer deadline is invalid");
  const wholeSeconds = anchorNanoseconds / 1_000_000_000n;
  const fraction = anchorNanoseconds % 1_000_000_000n;
  const epochMilliseconds = wholeSeconds * 1_000n;
  if (
    epochMilliseconds > 8_640_000_000_000_000n ||
    epochMilliseconds < -8_640_000_000_000_000n
  )
    throw new TypeError("Mesh legacy local offer deadline is invalid");
  const base = new Date(Number(epochMilliseconds)).toISOString().slice(0, 19);
  return `${base}.${fraction.toString().padStart(9, "0")}Z`;
}
