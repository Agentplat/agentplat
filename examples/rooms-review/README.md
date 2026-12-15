# Interactive Agent Rooms review

Two deterministic agents gather evidence and draft an artifact. A person reviews
the revisions and makes two independent decisions. The same workspace includes a
launch proposal and a purchase exception. Both scenarios use synthetic data.

## Start the workspace

Use Node.js 24+, Git and Corepack. From the repository root, install the
workspace once and build Rooms and its dependencies.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @agentplat/rooms... build
node examples/rooms-review/server.mjs
```

Open [the loopback workspace](http://127.0.0.1:4173/). Expand **Try the complete
review** for the walkthrough. Node's built-in SQLite stores each case in
`examples/rooms-review/data/review.sqlite` by default. Set `ROOM_REVIEW_DB` to a
fresh path for another run, and use the same path when restarting. Set `PORT` if
4173 is in use. The server binds to IPv4 loopback, trusts the local operator as
the assigned synthetic human reviewer, and uses zero model calls, credentials
or shared databases. Anyone with access to that local workspace can operate it.

## Verify a review

1. In **Launch proposal**, change six weeks to four. The comparison marks the
   duration and stop decision as changed and keeps the weekly review visible.
2. Deny the local effect on revision 2 and give a reason. Stop the server
   with Ctrl+C, start it with the same command and wait for reconnection.
   A second tab or a reload should show the same denial and revision.
3. Change the requirement to five weeks. Approve revision 3 and download the
   JSON receipt. It records the revision-2 denial, revision-3 approval and
   an empty `effects` array. The approved draft and its source are pinned
   by ID and revision. The SHA-256 digest uses the UTF-8 bytes of the field
   object serialized by `JSON.stringify`.
4. Optionally select **Authorize and record** on revision 3. Download again
   and check the single effect with that revision and the task authorization ID.
   The only effect is a receipt held in the example database.
5. In **Purchase exception**, lower the cap from USD 800 to USD 500. Its
   evidence and acceptance policy concern a supplier quote and separate finance
   review. Proposal policy instead concerns weekly review and a stop decision.

Use Tab and Enter from the page's skip link to reach the revision controls. The
client polls complete snapshots and fences commands by snapshot revision and
approval ID. A conflicting command asks the reviewer to inspect the current
snapshot. Reconnection rebuilds the view from SQLite. Reasons for decisions
belong to the displayed revision. Reloading discards unsent form values.

```sh
node --test examples/rooms-review/review.test.mjs
```

The tests cover persisted revision identity, stale and concurrent decisions,
one local effect after authorization, the second scenario, the handoff,
reassignment, source withdrawal, the operator's exceptions and the host workflow.

## Check the first receipt

After step 3, keep the first downloaded JSON file outside the source checkout.
Run the following command from the repository root with the path to that file.

```sh
node examples/rooms-review/check-walkthrough.mjs "$RECEIPT"
```

The checker expects the unmodified launch scenario, the original reviewer,
the six-, four- and five-week drafts and zero effects. It distinguishes a
manual denial on revision 2 from a task that closed automatically when the
draft changed. It prints a short summary without the reason, IDs or times.
The first download is a local, unsigned record. The check covers consistency
only. It cannot prove who operated the demo or whether a restart occurred.
See the [pilot protocol](pilot.md) for the separate observation requirements.

## Review authority

| Item | Owner | Binding |
| --- | --- | --- |
| Source document | Host application | Source ID, revision, origin and content digest |
| Draft and version | AgentPlat Agent Room | Room ID, artifact ID and artifact version, with the source binding retained per version |
| Approval | AgentPlat Agent Room | Approval ID, target artifact version or effect task, human participant and expiration |
| Local effect | Example host | Room task ID, artifact version and task authorization ID |
| Host workflow output | Purchase workflow | Workflow step, Room ID and consumed decision ID |

**Simulate a source change** advances the host reference with a replacement
finding. A draft based on the previous revision cannot be approved. Refreshing
the source creates new evidence and a new draft version. Withdrawing the source
closes open decisions and preserves historical decisions. Simultaneous updates
to the same snapshot yield one winner. The reference is a test of host-owned
source identity alongside Room-owned versions and decisions. Applications using
the standalone Artifacts or Planning Artifacts packages can supply the same
binding from their owning store. See the [Artifacts contract](../../packages/artifacts/README.md)
and [Planning Artifacts contract](../../packages/planning-artifacts/README.md).

The handoff preview shows the research finding and Room-scoped memory selected
for sharing, the audience and the research agent's attribution. The research
agent's working note stays in agent-scoped memory. Sharing writes the selected
summary to the Room timeline. The browser projects explicit fields and sees
only the scope label for the private note.

The example records the public Room repository operations it uses and replays
them into an isolated in-memory repository. SQLite commits the operation
journal and the local effect together through a compare-and-set update.
RoomService remains the authority for decisions and the task checkpoint gates
the local effect. The store keeps a bounded history for this demonstration.
The [PostgreSQL collaboration guide](../../docs/getting-started/persistent-collaboration.md)
covers the persistent integration path for applications.

## Handle exceptions

| Scenario | Next action | Audit evidence |
| --- | --- | --- |
| Source revision changed | Refresh source and draft | Source update, new Room draft and closure |
| Decision window expired | Open a fresh review | Expired decision and a new review on a new draft version |
| Local effect denied | Acknowledge denial | Denial and an operator note, with no effect for that task |

The inbox shows the age of each incident, who owns the next action, budget and
resolution. A natural review window is one hour. The test advances an injected
clock to exercise expiry instantly. **Transfer review** assigns pending decisions
to the other synthetic reviewer and records a reason. Both identities are
operated by the local human at the keyboard.

## Wrap one step in a host workflow

This example uses a small deterministic purchase workflow as the host. Start
the server on a fresh Room database and point the CLI at that same path. Give
the host a separate database.

```sh
run_dir=$(mktemp -d)
ROOM_REVIEW_DB="$run_dir/room.sqlite" node examples/rooms-review/server.mjs &
room_pid=$!
node examples/rooms-review/orchestrator.mjs start "$run_dir/host.sqlite" "$run_dir/room.sqlite"
```

Open **Purchase exception** in the browser. The host remains
`awaiting_review` if you resume before approval. Approve the draft and run the
following commands in the same shell.

```sh
node examples/rooms-review/orchestrator.mjs resume "$run_dir/host.sqlite" "$run_dir/room.sqlite"
node examples/rooms-review/orchestrator.mjs rollback "$run_dir/host.sqlite" "$run_dir/room.sqlite"
kill "$room_pid"
```

Resume records the approved draft's cap once in the host state. Rollback clears
the host cap and leaves the Room decision available for audit. The host consumes
an approved snapshot and does its own conditional transition. The two databases
have independent transaction boundaries. The test closes and reopens both
before approving and resuming. A real host integration must define how it
handles policy changes after the snapshot it consumed.

## Reference profiles

| Profile | Components and dependencies | Data and check | Add the next profile when |
| --- | --- | --- | --- |
| Local agent | AgentPlat Runtime, deterministic local provider, Node.js | Synthetic echo input. Build with `corepack pnpm --filter @agentplat/runtime... build` and run `node examples/basic-runtime.mjs`. Expect `local:hello open source`. | A person and an agent need shared work, exact revisions or decisions that survive a restart. |
| Persistent Room with review | AgentPlat Agent Rooms, Runtime, loopback HTTP, SQLite and a browser | Synthetic proposal and purchase exception in separate Rooms. Run the browser walkthrough and focused tests above. For multi-user persistence, see the [PostgreSQL guide](../../docs/getting-started/persistent-collaboration.md). | Independent processes or administrative boundaries need peer identity and coordination recovery. |
| Distributed coordination | AgentPlat Agent Mesh, its protocol, crypto, HTTP and PostgreSQL adapters, Collective Runtime and Collective Quorum | Synthetic signed messages across four peers. Run `corepack pnpm run example:mesh-multiprocess` with the isolated database and ports described in the [Mesh example](../mesh-multiprocess/README.md). Check duplicate handling, replay and peer restart. | Extend only after identifying peer discovery, resilience or trust requirements and testing them under the intended conditions. |

The second application adds one configuration entry in
[`scenarios.mjs`](scenarios.mjs). The Room composition, participant binding,
timeline, SQLite store and browser are shared. The separate host adapter above
is an additional integration exercise. No independent engineer-hour
measurement is available. The [review pilot protocol](pilot.md) includes a
repeatable timing procedure and conditions for interpreting the evidence.
