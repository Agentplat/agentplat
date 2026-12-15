import type { CollectiveQuorumMembershipBindingV1 } from "@agentplat/collective-quorum";
import type {
  CollectiveSyncCursorV1,
  CollectiveSyncRecordV1,
  CollectiveSyncRepositoryV1,
  CollectiveSyncScopeV1,
  CollectiveSyncSessionV1,
} from "./contracts.js";
import { collectiveSyncMessageIdV1 } from "./crypto.js";

export async function replayProgress(
  repository: CollectiveSyncRepositoryV1,
  scope: CollectiveSyncScopeV1,
  syncDomain: string,
  membership: CollectiveQuorumMembershipBindingV1,
): Promise<CollectiveSyncSessionV1> {
  // Keep recovery independent of the user's catch-up session and its receipts.
  const sessionId = await collectiveSyncMessageIdV1("replay", {
    tenantId: scope.tenantId,
    meshId: scope.meshId,
    policyDomainId: scope.policyDomainId,
    peerId: scope.peerId,
    instanceId: scope.instanceId,
    syncDomain,
  });
  const stored = await repository.loadSession(sessionId);
  if (
    stored &&
    (stored.sessionId !== sessionId ||
      stored.syncDomain !== syncDomain ||
      stored.status !== "transferring" ||
      stored.updatedAtLogicalMs === 0 ||
      stored.targetFrontier !== null ||
      stored.sourcePeerIds.length !== 0 ||
      stored.importedRecordDigests.length !== 0 ||
      stored.certificateId !== null ||
      stored.failureCode !== null)
  )
    throw new Error("sync_replay_progress_conflict");
  return (
    stored ??
    Object.freeze({
      schemaVersion: 1,
      sessionId,
      syncDomain,
      // The first writer records its binding. Applied effects survive rotation.
      membershipEpoch: membership.epoch,
      membershipConfigurationDigest: membership.configurationDigest,
      cursors: Object.freeze([]),
      targetFrontier: null,
      sourcePeerIds: Object.freeze([]),
      importedRecordDigests: Object.freeze([]),
      status: "transferring",
      certificateId: null,
      failureCode: null,
      updatedAtLogicalMs: 0,
    })
  );
}

export function sameCursors(
  left: readonly CollectiveSyncCursorV1[],
  right: readonly CollectiveSyncCursorV1[],
): boolean {
  return (
    left.length === right.length &&
    left.every((entry, index) => {
      const other = right[index]!;
      return (
        entry.streamId === other.streamId &&
        entry.sequence === other.sequence &&
        entry.headDigest === other.headDigest
      );
    })
  );
}

export function advanceCursors(
  cursors: readonly CollectiveSyncCursorV1[],
  records: readonly CollectiveSyncRecordV1[],
  through: readonly CollectiveSyncCursorV1[],
): readonly CollectiveSyncCursorV1[] {
  const next = new Map(cursors.map((cursor) => [cursor.streamId, cursor]));
  const limits = new Map(through.map((cursor) => [cursor.streamId, cursor]));
  for (const record of records) {
    const previous = next.get(record.streamId);
    if (
      record.sequence !== (previous?.sequence ?? 0) + 1 ||
      record.predecessorDigest !== (previous?.headDigest ?? null)
    )
      throw new Error("sync_chunk_cursor_conflict");
    next.set(
      record.streamId,
      Object.freeze({
        streamId: record.streamId,
        sequence: record.sequence,
        headDigest: record.recordDigest,
      }),
    );
  }
  for (const cursor of next.values()) {
    const limit = limits.get(cursor.streamId);
    if (
      !limit ||
      cursor.sequence > limit.sequence ||
      (cursor.sequence === limit.sequence &&
        cursor.headDigest !== limit.headDigest)
    )
      throw new Error("sync_chunk_outside_frontier");
  }
  return Object.freeze(
    [...next.values()].sort((left, right) =>
      left.streamId < right.streamId
        ? -1
        : left.streamId > right.streamId
          ? 1
          : 0,
    ),
  );
}
