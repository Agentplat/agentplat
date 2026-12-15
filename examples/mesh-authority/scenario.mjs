import { Buffer } from 'node:buffer';
import { createHash, webcrypto } from 'node:crypto';

import { createMeshDiscoveryState } from '@agentplat/mesh/coordination';
import {
  createStaticMeshKeyResolver,
  DEFAULT_MESH_CRYPTO_POLICY,
  signMeshEnvelope,
  verifyMeshEnvelope,
} from '@agentplat/mesh-crypto';
import {
  compareMeshTimestamps,
  MESH_PROTOCOL,
  MESH_SIGNATURE_ALGORITHM,
  MESH_WIRE_VERSION,
  parseSignedMeshEnvelope,
  validateMeshEnvelopeContext,
} from '@agentplat/mesh-protocol';

const scope = { tenantId: 'shared-tenant', meshId: 'shared-mesh' };
const destination = {
  ...scope,
  peerId: 'peer-destination',
  instanceId: 'instance-destination',
  keyId: 'key-destination',
};
const originOrganization = 'organization-origin';
const resultSummary = 'Ready for local review.';
const resultDigest = `sha256:${createHash('sha256').update(resultSummary).digest('base64url')}`;

export function time(seconds) {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
}

function messageId(number) {
  const bytes = Buffer.alloc(16);
  bytes.writeUInt32BE(number, 12);
  return bytes.toString('base64url');
}

export async function createOriginPeer(peerId, generation) {
  const identity = Object.freeze({
    organizationId: originOrganization,
    peerId,
    instanceId: `${peerId}-instance-${generation}`,
    keyId: `${peerId}-key-${generation}`,
  });
  const { publicKey, privateKey } = await webcrypto.subtle.generateKey(
    MESH_SIGNATURE_ALGORITHM,
    false,
    ['sign', 'verify'],
  );
  const localRecord = Object.freeze({
    id: 'origin-private-record',
    note: 'Synthetic origin review notes',
    reviewed: true,
  });
  return {
    identity,
    localRecord,
    publicKey,
    confirm(assignment, sequence, seconds) {
      if (!localRecord.reviewed) throw new Error('Local review is incomplete');
      const payload = {
        ...assignment.claim,
        assigneePeerId: peerId,
        resultSummary,
        resultDigest,
      };
      return signMeshEnvelope({
        privateKey,
        envelope: {
          ...scope,
          protocol: MESH_PROTOCOL,
          wireVersion: MESH_WIRE_VERSION,
          messageId: messageId(sequence),
          type: payload.type,
          objectiveId: payload.objectiveId,
          sender: { peerId, instanceId: identity.instanceId },
          audience: { kind: 'peer', peerId: destination.peerId },
          sequence,
          sentAt: time(seconds),
          expiresAt: time(seconds + 30),
          causationId: assignment.causationId,
          payload,
          proof: { algorithm: MESH_SIGNATURE_ALGORITHM, keyId: identity.keyId },
        },
      });
    },
  };
}

// A destination operator provisions this head for the single synthetic work item.
export function assignmentFor(holder, epoch) {
  return Object.freeze({
    holder,
    causationId: messageId(1_000 + epoch),
    claim: Object.freeze({
      type: 'work.result',
      objectiveId: 'objective-a',
      objectiveDocumentId: 'document-a',
      objectiveRevision: 1,
      ownerPeerId: destination.peerId,
      ownerEpoch: 1,
      workItemId: 'work-a',
      workItemRevision: 1,
      assigneePeerId: holder.peerId,
      assignmentEpoch: epoch,
      assignmentAuthorityId: `award-${epoch}`,
      awardId: `award-${epoch}`,
      acceptanceId: `acceptance-${epoch}`,
      fencingToken: `award-${epoch}`,
      leaseExpiresAt: time(60),
      resultId: 'result-a',
    }),
  });
}

export function keyRecord(peer, revokedAt) {
  return {
    ...scope,
    peerId: peer.identity.peerId,
    keyId: peer.identity.keyId,
    publicKey: peer.publicKey,
    algorithm: MESH_SIGNATURE_ALGORITHM,
    validFrom: time(0),
    validUntil: time(90),
    ...(revokedAt ? { status: 'revoked', revokedAt } : { status: 'active' }),
  };
}

function transportRejected(reason) {
  return { transport: 'rejected', reason };
}

function effectDenied(reason) {
  return { transport: 'accepted', effect: 'denied', reason };
}

function isLiveAt(verifiedAt, expiresAt) {
  const comparison = compareMeshTimestamps(verifiedAt, expiresAt);
  return comparison.ok && comparison.value < 0;
}

export function createDestination() {
  const localRecord = Object.freeze({
    id: 'destination-private-record',
    note: 'Synthetic destination publication notes',
  });
  const writes = [];
  let trust;
  let assignment;
  let approvedAssignment;

  // Run synchronously with the current assignment and record the local effect.
  function decideEffect(envelope, member) {
    const { sender, payload, causationId, proof } = envelope;
    if (
      payload.type !== 'work.result' ||
      payload.resultSummary !== resultSummary ||
      payload.resultDigest !== resultDigest ||
      payload.checkpointId !== undefined ||
      envelope.extensions !== undefined ||
      envelope.criticalExtensions !== undefined ||
      envelope.correlationId !== undefined
    ) {
      return effectDenied('unsupported_projection');
    }
    if (
      !assignment ||
      member.peerId !== assignment.holder.peerId ||
      member.organizationId !== assignment.holder.organizationId ||
      sender.instanceId !== assignment.holder.instanceId ||
      proof.keyId !== assignment.holder.keyId ||
      causationId !== assignment.causationId ||
      Object.entries(assignment.claim).some(
        ([field, value]) => payload[field] !== value,
      )
    ) {
      return effectDenied('assignment_not_current');
    }
    if (approvedAssignment !== assignment) {
      return effectDenied('local_approval_required');
    }

    // One in-memory write represents both the synthetic effect and its receipt.
    // The stable work item is the operation, independent of the envelope or epoch.
    const existing = writes.find(
      ({ receipt }) => receipt.workItemId === payload.workItemId,
    );
    if (existing) {
      return {
        transport: 'accepted',
        effect: 'already_applied',
        receipt: existing.receipt,
      };
    }
    const receipt = Object.freeze({
      workItemId: payload.workItemId,
      status: 'recorded',
    });
    writes.push(Object.freeze({ privateRecordId: localRecord.id, receipt }));
    return { transport: 'accepted', effect: 'applied', receipt };
  }

  return {
    localRecord,
    writes: () => writes.slice(),
    provision({ members, keys, validUntil = time(75) }) {
      const directory = new Map(
        members.map((member) => [member.peerId, member]),
      );
      const discovery = createMeshDiscoveryState({
        identity: destination,
        admittedPeers: members.map(({ peerId, instanceId }) => ({
          peerId,
          instanceIds: [instanceId],
          validUntil,
        })),
      });
      trust = {
        directory,
        discovery,
        resolver: createStaticMeshKeyResolver(keys),
      };
    },
    assign(next) {
      if (
        assignment &&
        next.claim.assignmentEpoch <= assignment.claim.assignmentEpoch
      ) {
        throw new Error('The destination requires a newer assignment epoch');
      }
      assignment = next;
      approvedAssignment = undefined;
    },
    approveCurrent() {
      if (!assignment) throw new Error('No assignment to approve');
      approvedAssignment = assignment;
    },
    async receive(wire, verifiedAt) {
      const snapshot = trust;
      if (!snapshot) return transportRejected('trust_unavailable');
      const parsed = parseSignedMeshEnvelope(wire);
      if (!parsed.ok) return transportRejected('invalid_envelope');
      const context = validateMeshEnvelopeContext(parsed.value, {
        ...scope,
        peerId: destination.peerId,
        receivedAt: verifiedAt,
      });
      if (!context.ok) return transportRejected(context.issues[0].code);
      const proof = await verifyMeshEnvelope({
        envelope: context.value,
        resolver: snapshot.resolver,
        policy: DEFAULT_MESH_CRYPTO_POLICY,
        verifiedAt,
      });
      if (!proof.verified) return transportRejected(proof.code);
      if (snapshot !== trust) return transportRejected('trust_changed');

      const { sender, proof: signature } = proof.envelope;
      const admission = snapshot.discovery.admittedPeers[sender.peerId];
      const member = snapshot.directory.get(sender.peerId);
      if (!admission || member?.organizationId !== originOrganization) {
        return transportRejected('sender_not_admitted');
      }
      if (!admission.instanceIds.includes(sender.instanceId)) {
        return transportRejected('sender_instance_not_admitted');
      }
      if (signature.keyId !== member.keyId) {
        return transportRejected('sender_key_not_admitted');
      }
      if (!isLiveAt(verifiedAt, admission.validUntil)) {
        return transportRejected('sender_admission_expired');
      }
      // The wire validator bounds a result's lifetime by the lease in its
      // payload. The effect decision checks that it matches the local lease.
      return decideEffect(proof.envelope, member);
    },
  };
}

export function createLocalLink(destination) {
  const requests = [];
  const responses = [];
  let connected = true;
  return {
    requests,
    responses,
    setConnected(value) {
      connected = value;
    },
    async transmit(envelope, verifiedAt, { loseReply = false } = {}) {
      if (!connected) return { transport: 'disconnected' };
      const request = JSON.stringify(envelope);
      requests.push(request);
      const reply = await destination.receive(Buffer.from(request), verifiedAt);
      if (loseReply) return { transport: 'unconfirmed' };
      const response = JSON.stringify(reply);
      responses.push(response);
      return JSON.parse(response);
    },
  };
}
