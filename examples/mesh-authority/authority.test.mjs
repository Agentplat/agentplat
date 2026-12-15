import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import {
  assignmentFor,
  createDestination,
  createLocalLink,
  createOriginPeer,
  keyRecord,
  time,
} from './scenario.mjs';

const recorded = {
  transport: 'accepted',
  effect: 'applied',
  receipt: { workItemId: 'work-a', status: 'recorded' },
};
const repeated = { ...recorded, effect: 'already_applied' };
const staleAssignment = {
  transport: 'accepted',
  effect: 'denied',
  reason: 'assignment_not_current',
};

test('key rotation, assignment authority and membership withdrawal are separate decisions', async () => {
  const first = await createOriginPeer('peer-origin', 1);
  const rotated = await createOriginPeer('peer-origin', 2);
  const destination = createDestination();
  const link = createLocalLink(destination);
  destination.provision({
    members: [first.identity],
    keys: [keyRecord(first)],
  });
  const initial = assignmentFor(first.identity, 1);
  destination.assign(initial);

  assert.deepEqual(
    await link.transmit(await first.confirm(initial, 1, 1), time(1)),
    {
      transport: 'accepted',
      effect: 'denied',
      reason: 'local_approval_required',
    },
  );
  destination.approveCurrent();
  const inFlight = await first.confirm(initial, 2, 2);
  destination.provision({
    members: [rotated.identity],
    keys: [keyRecord(first), keyRecord(rotated)],
  });
  assert.deepEqual(await link.transmit(inFlight, time(3)), {
    transport: 'rejected',
    reason: 'sender_instance_not_admitted',
  });
  const keys = [keyRecord(first, time(4)), keyRecord(rotated)];
  destination.provision({ members: [rotated.identity], keys });

  assert.deepEqual(await link.transmit(inFlight, time(4)), {
    transport: 'rejected',
    reason: 'key_revoked',
  });
  assert.deepEqual(
    await link.transmit(await rotated.confirm(initial, 3, 5), time(5)),
    staleAssignment,
  );
  assert.equal(destination.writes().length, 0);

  const next = assignmentFor(rotated.identity, 2);
  destination.assign(next);
  assert.deepEqual(
    await link.transmit(await rotated.confirm(next, 4, 6), time(6)),
    {
      transport: 'accepted',
      effect: 'denied',
      reason: 'local_approval_required',
    },
  );
  destination.approveCurrent();
  assert.deepEqual(
    await link.transmit(await rotated.confirm(next, 5, 7), time(7)),
    recorded,
  );

  // Keep the key valid deliberately to isolate the effect of removing membership.
  const finalConfirmation = await rotated.confirm(next, 6, 8);
  const duringWithdrawal = link.transmit(finalConfirmation, time(8));
  destination.provision({ members: [], keys });
  assert.deepEqual(await duringWithdrawal, {
    transport: 'rejected',
    reason: 'trust_changed',
  });
  assert.deepEqual(await link.transmit(finalConfirmation, time(9)), {
    transport: 'rejected',
    reason: 'sender_not_admitted',
  });
  assert.equal(destination.writes().length, 1);
});

test('reassignment during a disconnection fences delayed work and a lost reply leaves one effect', async () => {
  const first = await createOriginPeer('peer-origin-a', 1);
  const successor = await createOriginPeer('peer-origin-b', 1);
  const destination = createDestination();
  const link = createLocalLink(destination);
  destination.provision({
    members: [first.identity, successor.identity],
    keys: [keyRecord(first), keyRecord(successor)],
  });
  const initial = assignmentFor(first.identity, 1);
  destination.assign(initial);
  destination.approveCurrent();
  const delayed = await first.confirm(initial, 1, 1);

  link.setConnected(false);
  assert.deepEqual(await link.transmit(delayed, time(2)), {
    transport: 'disconnected',
  });
  assert.equal(link.requests.length, 0);
  assert.equal(destination.writes().length, 0);
  const replacement = assignmentFor(successor.identity, 2);
  destination.assign(replacement);
  destination.approveCurrent();

  link.setConnected(true);
  assert.deepEqual(await link.transmit(delayed, time(3)), staleAssignment);
  const superseded = await first.confirm(replacement, 2, 3);
  assert.deepEqual(await link.transmit(superseded, time(3)), staleAssignment);
  assert.equal(destination.writes().length, 0);

  const confirmation = await successor.confirm(replacement, 3, 4);
  assert.deepEqual(
    await link.transmit(confirmation, time(4), { loseReply: true }),
    { transport: 'unconfirmed' },
  );
  assert.equal(link.responses.length, 2);
  assert.equal(destination.writes().length, 1);
  const retry = await successor.confirm(replacement, 4, 5);
  const retries = await Promise.all([
    link.transmit(confirmation, time(5)),
    link.transmit(retry, time(5)),
  ]);
  assert.deepEqual(retries, [repeated, repeated]);

  const next = assignmentFor(first.identity, 3);
  destination.assign(next);
  destination.approveCurrent();
  assert.deepEqual(
    await link.transmit(await first.confirm(next, 5, 6), time(6)),
    repeated,
  );
  assert.deepEqual(destination.writes(), [
    { privateRecordId: destination.localRecord.id, receipt: recorded.receipt },
  ]);

  // Inspect all serialized requests and responses, including retries and denials.
  for (const wire of [...link.requests, ...link.responses]) {
    for (const { id, note } of [
      first.localRecord,
      successor.localRecord,
      destination.localRecord,
    ]) {
      assert.ok(!wire.includes(id));
      assert.ok(!wire.includes(note));
    }
  }
  for (const wire of link.requests) {
    const request = JSON.parse(wire);
    const { audience, payload, sender } = request;
    assert.deepEqual(audience, { kind: 'peer', peerId: 'peer-destination' });
    assert.deepEqual(Object.keys(request).sort(), [
      'audience',
      'causationId',
      'expiresAt',
      'meshId',
      'messageId',
      'objectiveId',
      'payload',
      'payloadHash',
      'proof',
      'protocol',
      'sender',
      'sentAt',
      'sequence',
      'tenantId',
      'type',
      'wireVersion',
    ]);
    const { resultSummary, resultDigest, ...claim } = payload;
    assert.equal(resultSummary, 'Ready for local review.');
    assert.equal(
      resultDigest,
      `sha256:${createHash('sha256').update(resultSummary).digest('base64url')}`,
    );
    // The protocol's required work fields carry only provisioned coordination data.
    const assigned = [initial, replacement, next].find(
      ({ claim: base }) => base.assignmentEpoch === claim.assignmentEpoch,
    );
    assert.deepEqual(claim, {
      ...assigned.claim,
      assigneePeerId: sender.peerId,
    });
  }
  assert.deepEqual(
    link.responses.map((wire) => JSON.parse(wire)),
    [staleAssignment, staleAssignment, repeated, repeated, repeated],
  );
});

test('an unexpired signing key and approval cannot extend expired admission', async () => {
  const worker = await createOriginPeer('peer-origin', 1);
  const destination = createDestination();
  const link = createLocalLink(destination);
  destination.provision({
    members: [worker.identity],
    keys: [keyRecord(worker)],
    validUntil: time(5),
  });
  const assignment = assignmentFor(worker.identity, 1);
  destination.assign(assignment);
  destination.approveCurrent();

  assert.deepEqual(
    await link.transmit(await worker.confirm(assignment, 1, 4), time(5)),
    { transport: 'rejected', reason: 'sender_admission_expired' },
  );
  assert.equal(destination.writes().length, 0);
});

test('the destination denies a signed result outside the agreed projection', async () => {
  const worker = await createOriginPeer('peer-origin', 1);
  const destination = createDestination();
  const link = createLocalLink(destination);
  destination.provision({
    members: [worker.identity],
    keys: [keyRecord(worker)],
  });
  const assignment = assignmentFor(worker.identity, 1);
  destination.assign(assignment);
  destination.approveCurrent();
  const resultWithCheckpoint = await worker.confirm(
    {
      ...assignment,
      claim: { ...assignment.claim, checkpointId: 'checkpoint-unshared' },
    },
    1,
    1,
  );

  assert.deepEqual(await link.transmit(resultWithCheckpoint, time(1)), {
    transport: 'accepted',
    effect: 'denied',
    reason: 'unsupported_projection',
  });
  assert.equal(destination.writes().length, 0);
});
