import assert from "node:assert/strict";
import test from "node:test";
import {
  COLLECTIVE_SYNC_MAX_CANONICAL_BYTES_V1,
  COLLECTIVE_SYNC_PROTOCOL_V1,
  COLLECTIVE_SYNC_SCHEMA_VERSION_V1,
  CollectiveSyncClientV1,
  CollectiveSyncHttpTransportV1,
  CollectiveSyncPeerV1,
  CollectiveSyncReadinessGateV1,
  InMemoryCollectiveSyncRepositoryV1,
  InMemoryCollectiveSyncTransportV1,
  collectiveSyncMessageIdV1,
  createCollectiveSyncFrontierV1,
  createCollectiveSyncRecordV1,
  handleCollectiveSyncHttpRequestV1,
  signCollectiveSyncEnvelopeV1,
} from "../dist/index.js";
import { MESH_SIGNATURE_ALGORITHM } from "../../mesh-protocol/dist/index.js";

const wallTime = "2030-01-01T00:00:00.000Z";
const binding = Object.freeze({
  epoch: 1,
  configurationDigest: `sha256:${"a".repeat(64)}`,
  memberPeerIds: Object.freeze(["peer.1", "peer.2", "peer.3"]),
  memberInstances: Object.freeze([
    { peerId: "peer.1", instanceId: "instance.1" },
    { peerId: "peer.2", instanceId: "instance.2" },
    { peerId: "peer.3", instanceId: "instance.3" },
  ]),
});

test("records are append-only, gap-free, and fork rejecting", async () => {
  const repository = new InMemoryCollectiveSyncRepositoryV1(scope("peer.1"));
  const first = await record(1, null, { kind: "accepted", value: 1 });
  const second = await record(2, first.recordDigest, {
    kind: "accepted",
    value: 2,
  });
  const result = await repository.append({
    syncDomain: "mission.1",
    membership: binding,
    records: [first, second],
  });
  assert.deepEqual(result.acceptedRecordDigests, [
    first.recordDigest,
    second.recordDigest,
  ]);
  assert.equal(result.frontier.entries[0].sequence, 2);
  assert.equal(
    (
      await repository.readRecord({
        syncDomain: "mission.1",
        streamId: first.streamId,
        sequence: 2,
      })
    )?.recordDigest,
    second.recordDigest,
  );
  const duplicate = await repository.append({
    syncDomain: "mission.1",
    membership: binding,
    records: [second],
  });
  assert.deepEqual(duplicate.duplicateRecordDigests, [second.recordDigest]);
  const fork = await record(2, first.recordDigest, {
    kind: "accepted",
    value: 99,
  });
  await assert.rejects(
    repository.append({
      syncDomain: "mission.1",
      membership: binding,
      records: [fork],
    }),
    /sync_stream_fork/,
  );
  const chunk = await repository.readAfter({
    syncDomain: "mission.1",
    membership: binding,
    cursors: [],
    maximumRecords: 1,
    maximumBytes: 100_000,
  });
  assert.equal(chunk.records.length, 1);
  assert.equal(chunk.hasMore, true);
  assert.equal(chunk.nextCursors[0].sequence, 1);

  const session = {
    schemaVersion: 1,
    sessionId: "sync.session.same-time",
    syncDomain: "mission.1",
    membershipEpoch: binding.epoch,
    membershipConfigurationDigest: binding.configurationDigest,
    targetFrontier: result.frontier,
    sourcePeerIds: ["peer.2", "peer.3"],
    cursors: result.frontier.entries,
    importedRecordDigests: [first.recordDigest, second.recordDigest],
    status: "transferring",
    certificateId: null,
    failureCode: null,
    updatedAtLogicalMs: 10,
  };
  await repository.saveSession(session);
  await repository.saveSession(session);
  await assert.rejects(
    repository.saveSession({ ...session, status: "certifying" }),
    /sync_session_same_time_conflict/,
  );
  await repository.saveSession(
    {
      ...session,
      status: "certifying",
      updatedAtLogicalMs: 11,
    },
    10,
  );
  await assert.rejects(
    repository.saveSession({ ...session, updatedAtLogicalMs: 12 }, 10),
    /sync_session_revision_conflict/,
  );
});

test("concurrent memory appends preserve both streams and resolve forks and duplicates", async () => {
  const left = await record(1, null, { value: "left" });
  const right = await createCollectiveSyncRecordV1({
    ...left,
    streamId: "stream.other",
  });
  const fork = await record(1, null, { value: "fork" });
  const gap = await record(3, left.recordDigest, { value: "gap" });
  for (let run = 0; run < 20; run++) {
    const makeRepository = () =>
      new InMemoryCollectiveSyncRepositoryV1(scope("peer.1"));
    const append = (repository, records) =>
      repository.append({
        syncDomain: left.syncDomain,
        membership: binding,
        records,
      });
    const concurrent = makeRepository();
    const inserted = await Promise.all([
      append(concurrent, [left]),
      append(concurrent, [right]),
    ]);
    assert.equal(
      inserted.flatMap((result) => result.acceptedRecordDigests).length,
      2,
    );
    assert.equal(
      (
        await concurrent.frontier({
          syncDomain: left.syncDomain,
          membership: binding,
        })
      ).entries.length,
      2,
    );

    const duplicate = makeRepository();
    const copies = await Promise.all([
      append(duplicate, [left]),
      append(duplicate, [left]),
    ]);
    assert.equal(
      copies.flatMap((result) => result.acceptedRecordDigests).length,
      1,
    );
    assert.deepEqual(
      copies.flatMap((result) => result.duplicateRecordDigests),
      [left.recordDigest],
    );

    const conflict = makeRepository();
    const forks = await Promise.allSettled([
      append(conflict, [left]),
      append(conflict, [right, fork]),
    ]);
    const winner = forks.find((result) => result.status === "fulfilled");
    const loser = forks.find((result) => result.status === "rejected");
    assert.ok(winner);
    assert.match(loser?.reason.message, /sync_stream_fork/);
    const frontier = await conflict.frontier({
      syncDomain: left.syncDomain,
      membership: binding,
    });
    assert.deepEqual(
      frontier.entries.map((entry) => entry.headDigest).sort(),
      [...winner.value.acceptedRecordDigests].sort(),
    );

    const atomic = makeRepository();
    await assert.rejects(
      append(atomic, [left, right, gap]),
      /sync_predecessor/,
    );
    assert.deepEqual(
      (
        await atomic.frontier({
          syncDomain: left.syncDomain,
          membership: binding,
        })
      ).entries,
      [],
    );
  }
});

test("signed envelopes with an excessive lifetime are rejected", async () => {
  const keys = new Map();
  for (const peerId of binding.memberPeerIds) {
    keys.set(
      peerId,
      await crypto.subtle.generateKey(MESH_SIGNATURE_ALGORITHM, true, [
        "sign",
        "verify",
      ]),
    );
  }
  const membership = membershipFor(keys);
  const local = new InMemoryCollectiveSyncRepositoryV1(scope("peer.1"));
  const frontier = await createCollectiveSyncFrontierV1({
    ...scope("peer.1"),
    syncDomain: "mission.1",
    membership: binding,
    entries: [],
  });
  const payload = {
    type: "sync.frontier.request",
    sessionId: "sync.session.overlong",
    syncDomain: "mission.1",
    membershipEpoch: binding.epoch,
    membershipConfigurationDigest: binding.configurationDigest,
    localFrontier: frontier,
    requestedAtLogicalMs: 100,
  };
  const request = await signCollectiveSyncEnvelopeV1({
    envelope: {
      protocol: COLLECTIVE_SYNC_PROTOCOL_V1,
      schemaVersion: COLLECTIVE_SYNC_SCHEMA_VERSION_V1,
      messageId: await collectiveSyncMessageIdV1("request", payload),
      tenantId: "tenant.1",
      meshId: "mesh.1",
      policyDomainId: "policy.1",
      senderPeerId: "peer.1",
      senderInstanceId: "instance.1",
      audiencePeerId: "peer.2",
      audienceInstanceId: "instance.2",
      issuedAt: wallTime,
      expiresAt: new Date(Date.parse(wallTime) + 60_000).toISOString(),
      payload,
      proof: {
        algorithm: MESH_SIGNATURE_ALGORITHM,
        keyId: "key.peer.1",
      },
    },
    privateKey: keys.get("peer.1").privateKey,
  });
  const peer = new CollectiveSyncPeerV1({
    scope: scope("peer.2"),
    signing: signing("peer.2", keys),
    membership,
    repository: local,
    clock: { now: () => ({ wallTime, logicalTimeMs: 100 }) },
    maximumEnvelopeTtlMs: 30_000,
  });
  assert.equal(await peer.handle(request), null);
});

test("HTTP request and response streams are capped without Content-Length", async () => {
  let invoked = false;
  const request = new Request(
    "http://127.0.0.1/agentplat/collective-sync/v1/exchange",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: oversizedBody(),
      duplex: "half",
    },
  );
  const response = await handleCollectiveSyncHttpRequestV1(
    {
      handle: async () => {
        invoked = true;
        return null;
      },
    },
    request,
  );
  assert.equal(response.status, 413);
  assert.equal(invoked, false);

  const transport = new CollectiveSyncHttpTransportV1({
    endpoints: { "peer.2": "http://127.0.0.1" },
    fetch: async () => new Response(oversizedBody(), { status: 200 }),
  });
  await assert.rejects(
    transport.exchange({ peerId: "peer.2", request: {} }),
    /collective_sync_response_too_large/,
  );
});

test("a joining peer catches up from matching member frontiers and becomes ready", async () => {
  const keys = new Map();
  for (const peerId of binding.memberPeerIds) {
    keys.set(
      peerId,
      await crypto.subtle.generateKey(MESH_SIGNATURE_ALGORITHM, true, [
        "sign",
        "verify",
      ]),
    );
  }
  const membership = membershipFor(keys);
  const transport = new InMemoryCollectiveSyncTransportV1();
  const repositories = new Map();
  const clock = { now: () => ({ wallTime, logicalTimeMs: 100 }) };
  const first = await record(1, null, {
    type: "objective.accepted",
    objectiveId: "objective.1",
  });
  const second = await record(2, first.recordDigest, {
    type: "work.accepted",
    workItemId: "work.1",
  });

  for (const peerId of ["peer.2", "peer.3"]) {
    const repository = new InMemoryCollectiveSyncRepositoryV1(scope(peerId));
    repositories.set(peerId, repository);
    await repository.append({
      syncDomain: "mission.1",
      membership: binding,
      records: [first, second],
    });
    transport.register(
      peerId,
      new CollectiveSyncPeerV1({
        scope: scope(peerId),
        signing: signing(peerId, keys),
        membership,
        repository,
        clock,
      }),
    );
  }

  const targetRepository = new InMemoryCollectiveSyncRepositoryV1(
    scope("peer.1"),
  );
  const replayed = [];
  const client = new CollectiveSyncClientV1({
    scope: scope("peer.1"),
    signing: signing("peer.1", keys),
    membership,
    repository: targetRepository,
    adapter: {
      validate: async (candidate) =>
        candidate.payload?.type?.endsWith(".accepted") === true,
      replay: async (records) =>
        replayed.push(...records.map(({ recordDigest }) => recordDigest)),
    },
    transport,
    clock,
    maximumRecordsPerChunk: 1,
  });
  const certificate = await client.catchUp({ syncDomain: "mission.1" });
  assert.equal(certificate.attestations.length, 2);
  assert.deepEqual(replayed, [first.recordDigest, second.recordDigest]);
  const sessionCertificate =
    await targetRepository.latestCertificate("mission.1");
  assert.equal(sessionCertificate?.certificateId, certificate.certificateId);
  const gate = new CollectiveSyncReadinessGateV1({
    scope: scope("peer.1"),
    repository: targetRepository,
    membership,
    clock,
  });
  assert.deepEqual(await gate.check({ syncDomain: "mission.1" }), {
    ready: true,
    reasonCode: "sync_ready",
    certificateId: certificate.certificateId,
    frontierDigest: certificate.frontier.frontierDigest,
  });

  const third = await record(3, second.recordDigest, {
    type: "result.accepted",
    resultId: "result.1",
  });
  await targetRepository.append({
    syncDomain: "mission.1",
    membership: binding,
    records: [third],
  });
  assert.equal(
    (await gate.check({ syncDomain: "mission.1" })).reasonCode,
    "sync_local_frontier_changed",
  );
});

test("an authenticated peer resolves one exact record without readiness certification", async () => {
  const keys = new Map();
  for (const peerId of binding.memberPeerIds) {
    keys.set(
      peerId,
      await crypto.subtle.generateKey(MESH_SIGNATURE_ALGORITHM, true, [
        "sign",
        "verify",
      ]),
    );
  }
  const membership = membershipFor(keys);
  const transport = new InMemoryCollectiveSyncTransportV1();
  const clock = { now: () => ({ wallTime, logicalTimeMs: 100 }) };
  const source = new InMemoryCollectiveSyncRepositoryV1(scope("peer.2"));
  const exact = await record(1, null, {
    type: "planning.artifact.publication",
    value: "exact",
  });
  await source.append({
    syncDomain: "mission.1",
    membership: binding,
    records: [exact],
  });
  transport.register(
    "peer.2",
    new CollectiveSyncPeerV1({
      scope: scope("peer.2"),
      signing: signing("peer.2", keys),
      membership,
      repository: source,
      clock,
    }),
  );

  const target = new InMemoryCollectiveSyncRepositoryV1(scope("peer.1"));
  const replayed = [];
  const client = new CollectiveSyncClientV1({
    scope: scope("peer.1"),
    signing: signing("peer.1", keys),
    membership,
    repository: target,
    adapter: {
      validate: async (candidate) =>
        candidate.recordDigest === exact.recordDigest,
      replay: async (records) => replayed.push(...records),
    },
    transport,
    clock,
  });
  assert.equal(
    (
      await client.resolveRecord({
        peerId: "peer.2",
        syncDomain: exact.syncDomain,
        streamId: exact.streamId,
        sequence: exact.sequence,
      })
    )?.recordDigest,
    exact.recordDigest,
  );
  assert.equal(replayed.length, 1);
  assert.equal(
    (
      await target.readRecord({
        syncDomain: exact.syncDomain,
        streamId: exact.streamId,
        sequence: 1,
      })
    )?.recordDigest,
    exact.recordDigest,
  );
  assert.equal(await target.latestCertificate(exact.syncDomain), undefined);
  assert.equal(
    await client.resolveRecord({
      peerId: "peer.2",
      syncDomain: exact.syncDomain,
      streamId: "stream.missing",
      sequence: 1,
    }),
    null,
  );
});

test("signed recovery blocks an old certificate and resumes an interrupted reducer", async () => {
  const records = await chain(2);
  const { sources, options } = await signedFixture(records);
  const syncDomain = records[0].syncDomain;
  const inputs = { syncDomain, sessionId: "sync.session.resumed" };
  const healthy = new InMemoryCollectiveSyncRepositoryV1(options.scope);
  const expected = [];
  const control = await new CollectiveSyncClientV1({
    ...options,
    repository: healthy,
    adapter: {
      validate: async () => true,
      replay: async (batch) =>
        expected.push(...batch.map(({ sequence }) => sequence)),
    },
  }).catchUp(inputs);
  assert.equal(control.attestations.length, 2);
  assert.equal(sources.length, 2);

  const repository = new InMemoryCollectiveSyncRepositoryV1(options.scope);
  const gate = new CollectiveSyncReadinessGateV1({ ...options, repository });
  const effects = new Set();
  const attempts = [];
  let fail = true;
  let valid = true;
  const adapter = {
    validate: async () => valid,
    replay: async (batch) => {
      for (const { sequence } of batch) {
        attempts.push(sequence);
        effects.add(sequence);
        if (fail) throw Error("reducer_interrupted");
      }
    },
  };
  const client = () =>
    new CollectiveSyncClientV1({ ...options, repository, adapter });
  await assert.rejects(client().catchUp(inputs), /reducer_interrupted/);
  assert.equal(
    (await repository.frontier({ syncDomain, membership: binding })).entries[0]
      .sequence,
    2,
  );
  assert.equal(await repository.latestCertificate(syncDomain), undefined);
  // This certificate has two valid signatures and a matching stored frontier.
  await repository.saveCertificate(control);
  assert.equal(
    (await gate.check({ syncDomain })).reasonCode,
    "sync_replay_pending",
  );
  assert.deepEqual([...effects], [1]);
  fail = false;
  valid = false;
  await assert.rejects(
    client().catchUp(inputs),
    /sync_domain_validation_rejected/,
  );
  assert.equal((await gate.check({ syncDomain })).ready, false);
  valid = true;
  const resumed = await client().catchUp(inputs);
  assert.equal(resumed.attestations.length, 2);
  assert.deepEqual([...effects], expected);
  assert.deepEqual(attempts, [1, 1, 2]);
  assert.equal((await gate.check({ syncDomain })).reasonCode, "sync_ready");
});

test("advertised prefixes transfer during source writes and readiness requires fresh agreement", async () => {
  const records = await chain(3);
  const { sources, options } = await signedFixture(records.slice(0, 2));
  const syncDomain = records[0].syncDomain;
  const repository = new InMemoryCollectiveSyncRepositoryV1(options.scope);
  const chunkSequences = [];
  let advanced = false;
  const client = new CollectiveSyncClientV1({
    ...options,
    repository,
    maximumRecordsPerChunk: 1,
    adapter: { validate: async () => true, replay: async () => {} },
    transport: {
      exchange: async (input) => {
        if (input.request.payload.type === "sync.chunk.request" && !advanced) {
          advanced = true;
          await Promise.all(
            sources.map((source) =>
              source.append({
                syncDomain,
                membership: binding,
                records: [records[2]],
              }),
            ),
          );
        }
        const result = await options.transport.exchange(input);
        if (result?.payload.type === "sync.chunk")
          chunkSequences.push(
            ...result.payload.records.map(({ sequence }) => sequence),
          );
        return result;
      },
    },
  });
  await assert.rejects(
    client.catchUp({ syncDomain }),
    /sync_attestation_threshold_unavailable/,
  );
  assert.deepEqual(chunkSequences, [1, 2]);
  assert.equal(await repository.latestCertificate(syncDomain), undefined);
  const certificate = await client.catchUp({ syncDomain });
  assert.equal(certificate.frontier.entries[0].sequence, 3);
  assert.deepEqual(chunkSequences, [1, 2, 3]);
});

test("resumed legacy sessions replace a full digest history with bounded chunk diagnostics", async (t) => {
  const records = await chain(256);
  const { options } = await signedFixture(records);
  const syncDomain = records[0].syncDomain;
  const sessionId = "sync.session.legacy";
  const legacy = Array.from(
    { length: 65_535 },
    (_, index) => `sha256:${index.toString(16).padStart(64, "0")}`,
  );
  for (const chunkSize of [1, 32, 128]) {
    const repository = new InMemoryCollectiveSyncRepositoryV1(options.scope);
    await repository.saveSession({
      schemaVersion: 1,
      sessionId,
      syncDomain,
      membershipEpoch: binding.epoch,
      membershipConfigurationDigest: binding.configurationDigest,
      targetFrontier: null,
      sourcePeerIds: [],
      cursors: [],
      importedRecordDigests: legacy,
      status: "transferring",
      certificateId: null,
      failureCode: null,
      updatedAtLogicalMs: 10,
    });
    const save = repository.saveSession.bind(repository);
    let digestBytes = 0;
    let cumulativeDigestBytes = 0;
    const seen = [];
    repository.saveSession = async (session, expectedRevision) => {
      assert.ok(session.importedRecordDigests.length <= chunkSize);
      if (
        session.sessionId === sessionId &&
        session.status !== "ready" &&
        session.importedRecordDigests.length > 0
      ) {
        digestBytes += Buffer.byteLength(
          JSON.stringify(session.importedRecordDigests),
        );
        seen.push(...session.importedRecordDigests);
        cumulativeDigestBytes += Buffer.byteLength(JSON.stringify(seen));
      }
      return save(session, expectedRevision);
    };
    const certificate = await new CollectiveSyncClientV1({
      ...options,
      repository,
      maximumRecordsPerChunk: chunkSize,
      adapter: { validate: async () => true, replay: async () => {} },
    }).catchUp({ syncDomain, sessionId });
    assert.equal(certificate.frontier.entries[0].sequence, records.length);
    assert.deepEqual(
      seen,
      records.map(({ recordDigest }) => recordDigest),
    );
    assert.equal(digestBytes, records.length * 74 + records.length / chunkSize);
    assert.ok(digestBytes < cumulativeDigestBytes);
    t.diagnostic(
      `chunk size ${chunkSize}: ${digestBytes} serialized digest bytes, ${cumulativeDigestBytes} if cumulative`,
    );
  }
});

async function signedFixture(records) {
  const keys = new Map(
    await Promise.all(
      binding.memberPeerIds.map(async (peerId) => [
        peerId,
        await crypto.subtle.generateKey(MESH_SIGNATURE_ALGORITHM, true, [
          "sign",
          "verify",
        ]),
      ]),
    ),
  );
  const membership = membershipFor(keys);
  const transport = new InMemoryCollectiveSyncTransportV1();
  const clock = { now: () => ({ wallTime, logicalTimeMs: 100 }) };
  const sources = await Promise.all(
    ["peer.2", "peer.3"].map(async (peerId) => {
      const repository = new InMemoryCollectiveSyncRepositoryV1(scope(peerId));
      await repository.append({
        syncDomain: records[0].syncDomain,
        membership: binding,
        records,
      });
      transport.register(
        peerId,
        new CollectiveSyncPeerV1({
          scope: scope(peerId),
          signing: signing(peerId, keys),
          membership,
          repository,
          clock,
        }),
      );
      return repository;
    }),
  );
  return {
    sources,
    options: {
      scope: scope("peer.1"),
      signing: signing("peer.1", keys),
      membership,
      transport,
      clock,
    },
  };
}

async function chain(length) {
  const records = [];
  for (let sequence = 1; sequence <= length; sequence++) {
    records.push(
      await record(sequence, records.at(-1)?.recordDigest ?? null, {
        value: sequence,
      }),
    );
  }
  return records;
}

async function record(sequence, predecessorDigest, payload) {
  return createCollectiveSyncRecordV1({
    tenantId: "tenant.1",
    meshId: "mesh.1",
    policyDomainId: "policy.1",
    syncDomain: "mission.1",
    streamId: "stream.objective.1",
    sequence,
    predecessorDigest,
    payload,
    createdAtLogicalMs: sequence,
  });
}

function scope(peerId) {
  return {
    tenantId: "tenant.1",
    meshId: "mesh.1",
    policyDomainId: "policy.1",
    peerId,
    instanceId: `instance.${peerId.split(".")[1]}`,
  };
}

function signing(peerId, keys) {
  return {
    privateKey: keys.get(peerId).privateKey,
    keyId: `key.${peerId}`,
    algorithm: MESH_SIGNATURE_ALGORITHM,
  };
}

function membershipFor(keys) {
  return {
    currentBinding: async () => binding,
    resolveBinding: async ({ epoch, configurationDigest }) =>
      epoch === binding.epoch &&
      configurationDigest === binding.configurationDigest
        ? binding
        : null,
    resolve: ({ tenantId, meshId, peerId, keyId, algorithm }) => {
      const pair = keys.get(peerId);
      if (
        !pair ||
        tenantId !== "tenant.1" ||
        meshId !== "mesh.1" ||
        keyId !== `key.${peerId}` ||
        algorithm !== MESH_SIGNATURE_ALGORITHM
      )
        return undefined;
      return {
        tenantId,
        meshId,
        peerId,
        keyId,
        algorithm,
        publicKey: pair.publicKey,
        validFrom: "2029-01-01T00:00:00.000Z",
        validUntil: "2031-01-01T00:00:00.000Z",
        status: "active",
      };
    },
  };
}

function oversizedBody() {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(
        new Uint8Array(COLLECTIVE_SYNC_MAX_CANONICAL_BYTES_V1 + 1),
      );
      controller.close();
    },
  });
}
