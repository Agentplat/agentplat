import { Pool } from "pg";
import {
  CollectiveSyncClientV1,
  CollectiveSyncPeerV1,
  CollectiveSyncReadinessGateV1,
  InMemoryCollectiveSyncTransportV1,
  createCollectiveSyncRecordV1,
} from "@agentplat/collective-sync";
import { MESH_SIGNATURE_ALGORITHM } from "@agentplat/mesh-protocol";
import { PostgresCollectiveSyncRepositoryV1 } from "../../dist/index.js";

const [schema, size, cut] = process.argv.slice(2);
if (!/^collective_sync_[a-f0-9]{32}$/.test(schema))
  throw new Error("invalid fixture schema");
const batchSize = Number(size);
const syncDomain = "mission.1";
const memberInstances = [1, 2, 3].map((number) => ({
  peerId: `peer.${number}`,
  instanceId: `instance.${number}`,
}));
const binding = {
  epoch: 1,
  configurationDigest: `sha256:${"a".repeat(64)}`,
  memberInstances,
  memberPeerIds: memberInstances.map(({ peerId }) => peerId),
};
const scope = (member) => ({
  ...member,
  tenantId: "tenant.1",
  meshId: "mesh.1",
  policyDomainId: "policy.1",
});
const wallTime = "2030-01-01T00:00:00.000Z";
const clock = { now: () => ({ wallTime, logicalTimeMs: 100 }) };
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
const membership = {
  currentBinding: async () => binding,
  resolveBinding: async ({ epoch, configurationDigest }) =>
    epoch === binding.epoch &&
    configurationDigest === binding.configurationDigest
      ? binding
      : null,
  resolve: ({ tenantId, meshId, peerId, keyId, algorithm }) => {
    const key = keys.get(peerId);
    if (
      !key ||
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
      publicKey: key.publicKey,
      validFrom: "2029-01-01T00:00:00.000Z",
      validUntil: "2031-01-01T00:00:00.000Z",
      status: "active",
    };
  },
};
const common = (member, repository) => ({
  scope: scope(member),
  membership,
  repository,
  clock,
  signing: {
    algorithm: MESH_SIGNATURE_ALGORITHM,
    privateKey: keys.get(member.peerId).privateKey,
    keyId: `key.${member.peerId}`,
  },
});
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
try {
  const records = [];
  for (let sequence = 1; sequence <= batchSize + 1; sequence++)
    records.push(
      await createCollectiveSyncRecordV1({
        ...scope(memberInstances[0]),
        syncDomain,
        streamId: "stream.1",
        sequence,
        predecessorDigest: records.at(-1)?.recordDigest ?? null,
        payload: { value: sequence },
        createdAtLogicalMs: sequence,
      }),
    );
  const transport = new InMemoryCollectiveSyncTransportV1();
  for (const member of memberInstances.slice(1)) {
    const source = new PostgresCollectiveSyncRepositoryV1(pool, {
      ...scope(member),
      schema,
    });
    await source.append({ syncDomain, membership: binding, records });
    transport.register(
      member.peerId,
      new CollectiveSyncPeerV1(common(member, source)),
    );
  }

  const member = memberInstances[0];
  const repository = new PostgresCollectiveSyncRepositoryV1(pool, {
    ...scope(member),
    schema,
  });
  if (cut === "stored") {
    const append = repository.append.bind(repository);
    repository.append = async (input) => {
      await append(input);
      process.exit(73);
    };
  }
  if (cut === "before_progress") {
    const save = repository.saveSession.bind(repository);
    repository.saveSession = async (session, expectedRevision) => {
      if (session.sessionId.startsWith("sync.replay.")) process.exit(73);
      await save(session, expectedRevision);
    };
  }
  const adapter = {
    validate: async ({ sequence, payload }) => payload?.value === sequence,
    replay: async (batch) => {
      for (const record of batch) {
        await pool.query(
          `INSERT INTO "${schema}".domain_effects AS effects (sequence, attempts)
           VALUES ($1, 1) ON CONFLICT (sequence) DO UPDATE SET attempts = effects.attempts + 1`,
          [record.sequence],
        );
        if (cut === "partial") process.exit(73);
      }
    },
  };
  const options = common(member, repository);
  const certificate = await new CollectiveSyncClientV1({
    ...options,
    adapter,
    transport,
    maximumRecordsPerChunk: batchSize,
  }).catchUp({ syncDomain, sessionId: "sync.session.restart" });
  const readiness = await new CollectiveSyncReadinessGateV1(options).check({
    syncDomain,
  });
  process.stdout.write(
    JSON.stringify({
      ready: readiness.ready,
      attestations: certificate.attestations.length,
      sequence: certificate.frontier.entries[0].sequence,
    }),
  );
} finally {
  await pool.end();
}
