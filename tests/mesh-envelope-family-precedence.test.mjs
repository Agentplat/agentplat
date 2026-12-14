import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  parseSignedMeshEnvelope,
  validateSignedMeshEnvelope
} from '@agentplat/mesh-protocol';

const encode = new TextEncoder();

async function fixture(version, name) {
  return JSON.parse(
    await readFile(
      new URL(
        `../packages/mesh-protocol/fixtures/${version}/${name}.json`,
        import.meta.url
      ),
      'utf8'
    )
  );
}

function assertIssue(envelope, code, path) {
  const expected = { ok: false, issues: [{ code, path }] };
  assert.deepEqual(validateSignedMeshEnvelope(envelope), expected);
  assert.deepEqual(
    parseSignedMeshEnvelope(encode.encode(JSON.stringify(envelope))),
    expected
  );
}

for (const version of ['v0', 'v1']) {
  test(`${version} Peer Card checks sender, audience, objective and causation in order`, async () => {
    const card = await fixture(version, 'peer-card');
    const envelope = {
      ...card,
      sender: { peerId: 'another-peer', instanceId: 'another-instance' },
      audience: { kind: 'mesh', topic: 'objective' },
      objectiveId: 'another-objective',
      causationId: card.messageId
    };
    assertIssue(envelope, 'invalid_payload', '$["payload"]["subjectPeerId"]');
    envelope.sender.peerId = card.sender.peerId;
    assertIssue(envelope, 'invalid_payload', '$["payload"]["instanceId"]');
    envelope.sender.instanceId = card.sender.instanceId;
    assertIssue(envelope, 'invalid_audience', '$["audience"]["topic"]');
    envelope.audience = card.audience;
    assertIssue(envelope, 'invalid_payload', '$["objectiveId"]');
    delete envelope.objectiveId;
    assertIssue(envelope, 'invalid_payload', '$["causationId"]');
    delete envelope.causationId;
    assert.deepEqual(validateSignedMeshEnvelope(envelope), {
      ok: true,
      value: card
    });
  });

  test(`${version} Work Decline checks assignee, owner audience, causation, objective and timing in order`, async () => {
    const decline = await fixture(version, 'work-decline');
    const envelope = {
      ...decline,
      sender: { ...decline.sender, peerId: 'another-peer' },
      audience: { kind: 'mesh', topic: 'work' },
      objectiveId: 'another-objective',
      payload: { ...decline.payload, acceptanceDeadline: decline.sentAt }
    };
    delete envelope.causationId;
    assertIssue(envelope, 'invalid_payload', '$["payload"]["assigneePeerId"]');
    envelope.sender = decline.sender;
    assertIssue(envelope, 'invalid_audience', '$["audience"]');
    envelope.audience = { kind: 'peer', peerId: 'another-peer' };
    assertIssue(envelope, 'invalid_audience', '$["audience"]["peerId"]');
    envelope.audience = decline.audience;
    assertIssue(envelope, 'invalid_payload', '$["causationId"]');
    envelope.causationId = decline.causationId;
    assertIssue(envelope, 'invalid_payload', '$["objectiveId"]');
    envelope.objectiveId = decline.objectiveId;
    assertIssue(
      envelope,
      'invalid_payload',
      '$["payload"]["acceptanceDeadline"]'
    );
    envelope.payload = decline.payload;
    assert.deepEqual(validateSignedMeshEnvelope(envelope), {
      ok: true,
      value: decline
    });
  });

  test(`${version} Lease Renewal checks envelope binding before lease expiry`, async () => {
    const renewal = await fixture(version, 'lease-renew');
    const envelope = {
      ...renewal,
      sender: { ...renewal.sender, peerId: 'another-peer' },
      audience: { kind: 'mesh', topic: 'work' },
      objectiveId: 'another-objective',
      sentAt: renewal.payload.leaseExpiresAt,
      expiresAt: new Date(
        Date.parse(renewal.payload.leaseExpiresAt) + 1000
      ).toISOString()
    };
    delete envelope.causationId;
    assertIssue(envelope, 'invalid_payload', '$["payload"]["assigneePeerId"]');
    envelope.sender = renewal.sender;
    assertIssue(envelope, 'invalid_audience', '$["audience"]');
    envelope.audience = renewal.audience;
    assertIssue(envelope, 'invalid_payload', '$["causationId"]');
    envelope.causationId = renewal.causationId;
    assertIssue(envelope, 'invalid_payload', '$["objectiveId"]');
    envelope.objectiveId = renewal.objectiveId;
    assertIssue(envelope, 'invalid_payload', '$["payload"]["leaseExpiresAt"]');
    envelope.sentAt = renewal.sentAt;
    envelope.expiresAt = renewal.expiresAt;
    assert.deepEqual(validateSignedMeshEnvelope(envelope), {
      ok: true,
      value: renewal
    });
  });

  test(`${version} Evidence checks audience and scope before content identity`, async () => {
    const claim = await fixture(version, 'evidence-claim');
    const envelope = {
      ...claim,
      audience: { kind: 'mesh', topic: 'work' },
      objectiveId: 'another-objective',
      payload: { ...claim.payload, claimId: `claim:${'0'.repeat(64)}` }
    };
    assertIssue(envelope, 'invalid_audience', '$["audience"]["topic"]');
    envelope.audience = claim.audience;
    assertIssue(envelope, 'invalid_payload', '$["objectiveId"]');
    delete envelope.objectiveId;
    assertIssue(envelope, 'invalid_payload', '$["payload"]["claimId"]');
    envelope.payload = claim.payload;
    assert.deepEqual(validateSignedMeshEnvelope(envelope), {
      ok: true,
      value: claim
    });
  });
}
