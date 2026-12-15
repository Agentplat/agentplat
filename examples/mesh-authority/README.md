# AgentPlat Agent Mesh authority across two domains

This local conformance example uses AgentPlat 1.11.0 and Mesh wire version 1.
An origin organization has two synthetic workers. A destination organization
owns one work item, its assignment, the local review decision and the resulting
record. Both organizations participate in a provisioned Mesh scope. The
destination checks organization affiliation in its own directory.

## Run

From the repository root, with Node.js 22.13+ and Corepack available:

```sh
corepack pnpm --filter @agentplat/mesh... install --frozen-lockfile
corepack pnpm --workspace-concurrency=1 --filter @agentplat/mesh... run build
node --test --test-concurrency=1 examples/mesh-authority/authority.test.mjs
```

Add `--offline` to the install command if the pnpm store is populated. The tests
run in a single process with an in-memory link and a fixture clock. They require
no credentials, sockets, services or persistent storage.

## What the tests exercise

| Scenario                                | Expected observation                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rotate the peer's key and instance      | A delayed result under the retired instance fails admission. After key revocation, that result fails live verification. The rotated identity needs a current assignment and local approval.                                                                                                                                                                   |
| Withdraw a peer or let admission expire | A result signed by a still-valid key fails admission.                                                                                                                                                                                                                                                                                                         |
| Disconnect and reassign locally         | The old holder's delayed confirmation can pass Mesh verification and admission after reconnection. The destination denies the effect under the superseded assignment.                                                                                                                                                                                         |
| Lose the response, then retry           | The caller sees `unconfirmed` while the destination holds one record. Repeat delivery, a freshly signed retry and confirmation in a later assignment epoch return the same receipt.                                                                                                                                                                           |
| Inspect the serialized exchange         | Requests contain required Mesh metadata, opaque coordination identifiers and a fixed status with its digest. Responses contain status codes and, for an applied effect, a receipt keyed by the shared work ID. Both private records stay in their own domains. A signed result carrying an extra checkpoint identifier fails the destination's effect policy. |

The fixture uses Agent Mesh's public parser, context validation, discovery state
and Web Crypto signing and verification. The destination checks the live key,
peer admission and organization binding before evaluating the application
decision. Its effect policy checks the current holder's peer, instance and key,
the assignment fields and expiry, the allowed projection and explicit approval
for that assignment. The fixture provisions assignment and acceptance metadata
locally. It exercises processing a signed `work.result` and leaves the award and
acceptance exchange outside the scenario.

## Operator responsibilities and evidence limits

- Each operator binds verified peer and instance identities to its organization
  and approved Mesh scope. The operator records the public key, the private key
  custodian, key validity and membership validity. Operators coordinate rotation
  and withdrawal, distribute updates and set a freshness limit that rejects
  work when trust state is unavailable or stale. Revocation in this test takes
  effect when the destination operator installs the updated records.
- Operators provision an authenticated and confidential channel between their
  endpoints. Ed25519 signatures verify envelope integrity and possession of the
  locally bound signing key. The in-memory link exercises delivery faults and
  captures serialized data. It supplies no channel confidentiality, endpoint
  authentication, key distribution or protected key custody. The fixture
  generates ephemeral keys and hashes only the approved status.
- The destination operator owns assignment changes, approval and effect
  recording. On disconnection the fixture gives the destination operator local
  access to advance the assignment. A deployment must establish how the
  authoritative assignment is maintained and how executors fence stale work.
  The single in-memory write demonstrates duplicate suppression for one work
  item in one process. Production effects require durable idempotency or fencing
  at the effect boundary and reconciliation for an unknown outcome. The test
  covers neither crash recovery nor transport replay protection.
- Each operator agrees on the permitted projection and governs local records and
  telemetry. The test inspects bytes on the link. The receiver's projection
  decision happens after delivery, so disclosure control starts with what the
  sender serializes. Treat routing metadata and opaque references as shared data
  when setting retention and access policy.

See the [Agent Mesh threat model](../../docs/security/agent-mesh-threat-model.md)
and [wire compatibility guide](../../docs/agent-mesh/compatibility.md).
