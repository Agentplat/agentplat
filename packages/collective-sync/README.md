# `@agentplat/collective-sync`

Provider-neutral authenticated causal anti-entropy for independently hosted
Agentplat collective peers.

## Installation (developer preview)

Install the coordinated preview explicitly:

```sh
npm install @agentplat/collective-sync@next
```

Keep all `@agentplat/*` packages on the same release version. npm's default
`latest` tag can point to an older preview. See the
[release channels](https://github.com/Agentplat/agentplat/blob/main/docs/release-channels.md)
for distribution status and version selection.

The package exposes signed, membership-bound frontier discovery, bounded chunk
transfer, receipts, threshold catch-up certificates, resumable repository
contracts, a readiness gate, an in-memory reference repository, and WHATWG
Fetch HTTP adapters. Importing it performs no network, filesystem, migration,
timer, or global-registration work.

## Minimal shape

```ts
import {
  CollectiveSyncClientV1,
  CollectiveSyncPeerV1,
  CollectiveSyncReadinessGateV1,
  InMemoryCollectiveSyncRepositoryV1,
} from "@agentplat/collective-sync";

const repository = new InMemoryCollectiveSyncRepositoryV1(scope);
const peer = new CollectiveSyncPeerV1({
  scope,
  signing,
  membership,
  repository,
  clock,
});
const client = new CollectiveSyncClientV1({
  scope,
  signing,
  membership,
  repository,
  transport,
  clock,
  adapter: {
    validate: (record) => domainReducer.accepts(record.payload),
    replay: (records) => domainReducer.replay(records.map((r) => r.payload)),
  },
});

await client.catchUp({ syncDomain: "mission.42.planning" });
// Availability-only lookup; this does not create a readiness certificate.
await client.resolveRecord({
  peerId: "peer.2",
  syncDomain: "planning.artifacts.v1",
  streamId: "planning.artifact.<fragment-digest>",
  sequence: 1,
});
const readiness = await new CollectiveSyncReadinessGateV1({
  scope,
  membership,
  repository,
  clock,
}).check({ syncDomain: "mission.42.planning" });
```

## Recovery and upgrades

Sync saves verified records and records reducer progress separately. The
adapter's `replay` promise must resolve after its effects are durable. After a
failure, Sync validates and replays the unconfirmed prefix in bounded batches
before it requests readiness attestations. The reducer must deduplicate
effects by record identity because a crash can interrupt a batch or occur
after replay completes and before Sync confirms it.

Applied cursors use a reserved `sync.replay.` session scoped to the peer
instance and Sync domain. Repositories persist it through their existing
session methods. Honor the optional expected revision on `saveSession` to
prevent stale writes during concurrent recovery. Keep the replay session
across restarts alongside the domain state it describes. After upgrading,
an otherwise valid certificate for a nonempty frontier with no applied
checkpoint reports `sync_replay_pending`. Run catch-up to validate and
replay the existing records before reusing readiness. Membership rotation
requires new attestations while retaining completed local replay progress.

Client-managed sessions set `importedRecordDigests` to the current attempt's
last imported chunk. The session codec can still read older cumulative
arrays, and the append-only record log and signed receipts retain their
roles. Sources bound each chunk to the advertised stream heads even when
writers append further records. A source restart or eviction of an advertised
frontier can require rediscovery. Attestations still require current heads.

## Security boundary

A source signature authenticates transport provenance only. The supplied domain
adapter must apply normal authority and semantic validation before records are
replayed. Do not create synchronization records from credentials, signing
material, raw prompts, private reasoning, transient inference context, or any
other content that is not explicitly safe to replicate.

`resolveRecord` authenticates one exact source response and replays one domain
validated record. It proves availability only; callers must not treat it as
threshold agreement or causal readiness.

The default readiness threshold is the current membership majority. A
certificate is invalid after membership rotation, instance change, or local
frontier movement. V1 does not claim Byzantine consensus or reconcile forks.
Incoming signed-envelope lifetimes default to a 30-second maximum, and HTTP
request and response streams are stopped after 1 MiB even when no
`Content-Length` header is present. Hosts may lower those bounds per deployment.
See the repository ADR and threat model for the complete invariants.
