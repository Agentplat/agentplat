import type {
  LeaseRenewPayload,
  MeshAudience,
  MeshAudienceTopic,
  MeshMessagePayload,
  MeshSender,
  WorkAcceptPayload,
  WorkAwardPayload,
  WorkBidPayload,
  WorkCheckpointPayload,
  WorkDeclinePayload,
  WorkOfferPayload,
  WorkProgressPayload,
  WorkReleasePayload,
  WorkResultPayload
} from './contracts.js';
import {
  fail,
  maximumAcceptanceWindowMs,
  maximumLeaseDurationMs,
  parseRfc3339
} from './validation-primitives.js';

type FamilyPayload<Family extends string> = Extract<
  MeshMessagePayload,
  { type: `${Family}.${string}` }
>;

interface EnvelopeBindings {
  readonly sender: MeshSender;
  readonly audience: MeshAudience;
  readonly objectiveId: string | undefined;
  readonly causationId: string | undefined;
  readonly sentAt: bigint;
  readonly expiresAt: bigint;
}

/** Checks the envelope fields against the already validated, type-matched payload. */
export function validateMessageEnvelopeBindings(
  payload: MeshMessagePayload,
  envelope: EnvelopeBindings
): void {
  switch (payload.type) {
    case 'peer.hello':
    case 'peer.card':
    case 'peer.goodbye':
    case 'peer.ping':
    case 'peer.ping_ack':
      return validatePeerEnvelope(payload, envelope);
    case 'capability.advertise':
    case 'capability.withdraw':
      return validateCapabilityEnvelope(payload, envelope);
    case 'objective.announce':
    case 'objective.revise':
    case 'objective.cancel':
      return validateObjectiveEnvelope(payload, envelope);
    case 'work.offer':
    case 'work.bid':
    case 'work.award':
    case 'work.accept':
    case 'work.decline':
    case 'work.progress':
    case 'work.checkpoint':
    case 'work.result':
    case 'work.release':
    case 'work.cancel':
      return validateWorkEnvelope(payload, envelope);
    case 'lease.renew':
    case 'lease.takeover_proposal':
    case 'lease.vote':
    case 'lease.certificate':
      return validateLeaseEnvelope(payload, envelope);
    case 'evidence.claim':
    case 'evidence.attest':
    case 'evidence.challenge':
    case 'evidence.retract':
      return validateEvidenceEnvelope(payload, envelope);
    case 'trust.observation':
      requirePeerAudience(envelope.audience);
      return;
  }
  return payload satisfies never;
}

function validatePeerEnvelope(
  payload: FamilyPayload<'peer'>,
  { sender, audience, objectiveId, causationId }: EnvelopeBindings
): void {
  if (payload.type === 'peer.card') {
    requireSenderBinding(payload.subjectPeerId, sender.peerId, 'subjectPeerId');
  }
  if (payload.type === 'peer.card' || payload.type === 'peer.goodbye') {
    requireSenderBinding(payload.instanceId, sender.instanceId, 'instanceId');
  }
  if (payload.type === 'peer.ping' || payload.type === 'peer.ping_ack') {
    requirePeerAudience(audience);
  } else {
    requireMeshTopic(audience, 'membership');
  }
  if (payload.type !== 'peer.hello' && objectiveId !== undefined) {
    fail('invalid_payload', '$["objectiveId"]');
  }
  if (payload.type === 'peer.ping_ack' || payload.type === 'peer.goodbye') {
    requireCausation(causationId);
  } else if (payload.type === 'peer.card') {
    validateRevisionCausation(payload.cardRevision, causationId);
  }
}

function validateCapabilityEnvelope(
  payload: FamilyPayload<'capability'>,
  { sender, audience, causationId }: EnvelopeBindings
): void {
  if (payload.type === 'capability.advertise') {
    requireSenderBinding(payload.ownerPeerId, sender.peerId, 'ownerPeerId');
    requireMeshTopic(audience, 'capability');
    validateRevisionCausation(payload.capabilityRevision, causationId);
  } else {
    requireMeshTopic(audience, 'capability');
    requireCausation(causationId);
  }
}

function validateObjectiveEnvelope(
  payload: FamilyPayload<'objective'>,
  { sender, audience, objectiveId, causationId }: EnvelopeBindings
): void {
  if (payload.type !== 'objective.cancel') {
    requireSenderBinding(payload.issuerPeerId, sender.peerId, 'issuerPeerId');
  }
  requireMeshTopic(audience, 'objective');
  if (payload.type === 'objective.announce') {
    if (causationId !== undefined) {
      fail('invalid_payload', '$["causationId"]');
    }
  } else {
    requireCausation(causationId);
  }
  requireObjectiveBinding(objectiveId, payload.objectiveId);
}

function validateWorkEnvelope(
  payload: FamilyPayload<'work'>,
  {
    sender,
    audience,
    objectiveId,
    causationId,
    sentAt,
    expiresAt
  }: EnvelopeBindings
): void {
  validateWorkSender(payload, sender.peerId);
  if (payload.type === 'work.offer') {
    requireMeshTopic(audience, 'work');
    validateRevisionCausation(payload.offerAttempt, causationId);
  } else {
    requirePeerAudience(audience);
    if (
      (payload.type === 'work.bid' || payload.type === 'work.decline') &&
      audience.peerId !== payload.ownerPeerId
    ) {
      fail('invalid_audience', '$["audience"]["peerId"]');
    }
    requireCausation(causationId);
  }
  requireObjectiveBinding(objectiveId, payload.objectiveId);

  switch (payload.type) {
    case 'work.offer':
      return validateWorkOfferTimes(payload, sentAt, expiresAt);
    case 'work.bid':
      return validateWorkBidTimes(payload, sentAt, expiresAt);
    case 'work.award':
      return validateWorkAwardTimes(payload, sentAt, expiresAt);
    case 'work.accept':
    case 'work.decline':
      return validateWorkAssignmentResponseTimes(payload, sentAt, expiresAt);
    case 'work.progress':
    case 'work.checkpoint':
    case 'work.result':
      return validateWorkExecutionTimes(payload, sentAt, expiresAt);
    case 'work.release':
      if (payload.releaseAuthority === 'assignee') {
        validateWorkExecutionTimes(payload, sentAt, expiresAt);
      }
      return;
    case 'work.cancel':
      return;
  }
}

function validateWorkSender(
  payload: FamilyPayload<'work'>,
  peerId: string
): void {
  switch (payload.type) {
    case 'work.offer':
    case 'work.award':
    case 'work.cancel':
      return requireSenderBinding(payload.ownerPeerId, peerId, 'ownerPeerId');
    case 'work.bid':
      return requireSenderBinding(payload.bidderPeerId, peerId, 'bidderPeerId');
    case 'work.accept':
    case 'work.decline':
    case 'work.progress':
    case 'work.checkpoint':
    case 'work.result':
      return requireSenderBinding(
        payload.assigneePeerId,
        peerId,
        'assigneePeerId'
      );
    case 'work.release':
      if (payload.releaseAuthority === 'owner') {
        requireSenderBinding(payload.ownerPeerId, peerId, 'ownerPeerId');
      }
      if (payload.releaseAuthority === 'assignee') {
        requireSenderBinding(payload.assigneePeerId, peerId, 'assigneePeerId');
      }
      return;
  }
}

function validateLeaseEnvelope(
  payload: FamilyPayload<'lease'>,
  {
    sender,
    audience,
    objectiveId,
    causationId,
    sentAt,
    expiresAt
  }: EnvelopeBindings
): void {
  switch (payload.type) {
    case 'lease.renew':
      requireSenderBinding(
        payload.assigneePeerId,
        sender.peerId,
        'assigneePeerId'
      );
      break;
    case 'lease.takeover_proposal':
      requireSenderBinding(
        payload.proposerPeerId,
        sender.peerId,
        'proposerPeerId'
      );
      break;
    case 'lease.vote':
      requireSenderBinding(
        payload.witnessPeerId,
        sender.peerId,
        'witnessPeerId'
      );
      break;
    case 'lease.certificate':
      requireSenderBinding(
        payload.certificateAssemblerPeerId,
        sender.peerId,
        'certificateAssemblerPeerId'
      );
      break;
  }
  requirePeerAudience(audience);
  requireCausation(causationId);
  requireObjectiveBinding(objectiveId, payload.objectiveId);
  if (payload.type === 'lease.renew') {
    validateWorkExecutionTimes(payload, sentAt, expiresAt);
  }
}

function validateEvidenceEnvelope(
  payload: FamilyPayload<'evidence'>,
  { audience, objectiveId, causationId }: EnvelopeBindings
): void {
  requireMeshTopic(audience, 'evidence');
  if (
    payload.scope.kind === 'mesh'
      ? objectiveId !== undefined
      : objectiveId === undefined
  ) {
    fail('invalid_payload', '$["objectiveId"]');
  }

  const references =
    payload.type === 'evidence.retract' ? [] : payload.basisReferences;
  if (
    payload.scope.kind === 'work' ||
    references.some((reference) => reference.kind === 'mesh_record')
  ) {
    requireCausation(causationId);
  }
}

function requireSenderBinding(
  claimed: string | undefined,
  sender: string,
  field: string
): void {
  if (claimed !== sender) {
    fail('invalid_payload', `$["payload"]["${field}"]`);
  }
}

function requireMeshTopic(
  audience: MeshAudience,
  topic: MeshAudienceTopic
): void {
  if (audience.kind === 'mesh' && audience.topic !== topic) {
    fail('invalid_audience', '$["audience"]["topic"]');
  }
}

function requirePeerAudience(
  audience: MeshAudience
): asserts audience is Extract<MeshAudience, { kind: 'peer' }> {
  if (audience.kind !== 'peer') {
    fail('invalid_audience', '$["audience"]');
  }
}

function requireCausation(causationId: string | undefined): void {
  if (causationId === undefined) {
    fail('invalid_payload', '$["causationId"]');
  }
}

function validateRevisionCausation(
  revision: number,
  causationId: string | undefined
): void {
  if (
    (revision === 1 && causationId !== undefined) ||
    (revision > 1 && causationId === undefined)
  ) {
    fail('invalid_payload', '$["causationId"]');
  }
}

function requireObjectiveBinding(
  objectiveId: string | undefined,
  payloadObjectiveId: string
): void {
  if (objectiveId === undefined || objectiveId !== payloadObjectiveId) {
    fail('invalid_payload', '$["objectiveId"]');
  }
}

const maximumWorkBidWindowMs = 60 * 60 * 1_000;
const maximumWorkDeadlineMs = 30 * 24 * 60 * 60 * 1_000;

function validateWorkOfferTimes(
  payload: WorkOfferPayload,
  sentAt: bigint,
  expiresAt: bigint
): void {
  const bidDeadline = parseRfc3339(
    payload.bidDeadline,
    '$["payload"]["bidDeadline"]'
  );
  const workDeadline = parseRfc3339(
    payload.workDeadline,
    '$["payload"]["workDeadline"]'
  );
  if (bidDeadline <= sentAt) {
    fail('invalid_payload', '$["payload"]["bidDeadline"]');
  }
  if (workDeadline <= bidDeadline) {
    fail('invalid_payload', '$["payload"]["workDeadline"]');
  }
  if (bidDeadline - sentAt > BigInt(maximumWorkBidWindowMs) * 1_000_000n) {
    fail('invalid_payload', '$["payload"]["bidDeadline"]');
  }
  if (workDeadline - sentAt > BigInt(maximumWorkDeadlineMs) * 1_000_000n) {
    fail('invalid_payload', '$["payload"]["workDeadline"]');
  }
  if (expiresAt > bidDeadline) {
    fail('invalid_lifetime', '$["expiresAt"]');
  }
}

function validateWorkBidTimes(
  payload: WorkBidPayload,
  sentAt: bigint,
  expiresAt: bigint
): void {
  const bidExpiresAt = parseRfc3339(
    payload.bidExpiresAt,
    '$["payload"]["bidExpiresAt"]'
  );
  const bidDeadline = parseRfc3339(
    payload.bidDeadline,
    '$["payload"]["bidDeadline"]'
  );
  const expectedCompletionAt = parseRfc3339(
    payload.expectedCompletionAt,
    '$["payload"]["expectedCompletionAt"]'
  );
  const workDeadline = parseRfc3339(
    payload.workDeadline,
    '$["payload"]["workDeadline"]'
  );
  if (bidExpiresAt <= sentAt) {
    fail('invalid_payload', '$["payload"]["bidExpiresAt"]');
  }
  if (bidExpiresAt > bidDeadline) {
    fail('invalid_payload', '$["payload"]["bidExpiresAt"]');
  }
  if (bidDeadline >= expectedCompletionAt) {
    fail('invalid_payload', '$["payload"]["expectedCompletionAt"]');
  }
  if (expectedCompletionAt > workDeadline) {
    fail('invalid_payload', '$["payload"]["expectedCompletionAt"]');
  }
  if (bidDeadline - sentAt > BigInt(maximumWorkBidWindowMs) * 1_000_000n) {
    fail('invalid_payload', '$["payload"]["bidDeadline"]');
  }
  if (workDeadline - sentAt > BigInt(maximumWorkDeadlineMs) * 1_000_000n) {
    fail('invalid_payload', '$["payload"]["workDeadline"]');
  }
  if (expiresAt > bidExpiresAt) {
    fail('invalid_lifetime', '$["expiresAt"]');
  }
}

function validateWorkAwardTimes(
  payload: WorkAwardPayload,
  sentAt: bigint,
  expiresAt: bigint
): void {
  const leaseStartsAt = parseRfc3339(
    payload.leaseStartsAt,
    '$["payload"]["leaseStartsAt"]'
  );
  const acceptanceDeadline = parseRfc3339(
    payload.acceptanceDeadline,
    '$["payload"]["acceptanceDeadline"]'
  );
  const leaseExpiresAt = parseRfc3339(
    payload.leaseExpiresAt,
    '$["payload"]["leaseExpiresAt"]'
  );
  const workDeadline = parseRfc3339(
    payload.workDeadline,
    '$["payload"]["workDeadline"]'
  );
  if (leaseStartsAt < sentAt) {
    fail('invalid_payload', '$["payload"]["leaseStartsAt"]');
  }
  if (acceptanceDeadline <= leaseStartsAt) {
    fail('invalid_payload', '$["payload"]["acceptanceDeadline"]');
  }
  if (leaseExpiresAt < acceptanceDeadline) {
    fail('invalid_payload', '$["payload"]["leaseExpiresAt"]');
  }
  if (workDeadline < leaseExpiresAt) {
    fail('invalid_payload', '$["payload"]["workDeadline"]');
  }
  if (
    acceptanceDeadline - sentAt >
    BigInt(maximumAcceptanceWindowMs) * 1_000_000n
  ) {
    fail('invalid_payload', '$["payload"]["acceptanceDeadline"]');
  }
  if (
    leaseExpiresAt - leaseStartsAt >
    BigInt(maximumLeaseDurationMs) * 1_000_000n
  ) {
    fail('invalid_payload', '$["payload"]["leaseExpiresAt"]');
  }
  if (workDeadline - sentAt > BigInt(maximumWorkDeadlineMs) * 1_000_000n) {
    fail('invalid_payload', '$["payload"]["workDeadline"]');
  }
  if (expiresAt > acceptanceDeadline) {
    fail('invalid_lifetime', '$["expiresAt"]');
  }
}

function validateWorkAssignmentResponseTimes(
  payload: WorkAcceptPayload | WorkDeclinePayload,
  sentAt: bigint,
  expiresAt: bigint
): void {
  const acceptanceDeadline = parseRfc3339(
    payload.acceptanceDeadline,
    '$["payload"]["acceptanceDeadline"]'
  );
  if (sentAt >= acceptanceDeadline) {
    fail('invalid_payload', '$["payload"]["acceptanceDeadline"]');
  }
  if (expiresAt > acceptanceDeadline) {
    fail('invalid_lifetime', '$["expiresAt"]');
  }
}

function validateWorkExecutionTimes(
  payload:
    | WorkProgressPayload
    | WorkCheckpointPayload
    | WorkResultPayload
    | WorkReleasePayload
    | LeaseRenewPayload,
  sentAt: bigint,
  expiresAt: bigint
): void {
  const leaseExpiresAt = parseRfc3339(
    payload.leaseExpiresAt,
    '$["payload"]["leaseExpiresAt"]'
  );
  if (sentAt >= leaseExpiresAt) {
    fail('invalid_payload', '$["payload"]["leaseExpiresAt"]');
  }
  if (expiresAt > leaseExpiresAt) {
    fail('invalid_lifetime', '$["expiresAt"]');
  }
}
