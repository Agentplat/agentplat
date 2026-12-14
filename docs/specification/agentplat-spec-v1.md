# AgentPlat Specification v1

**Defines:** the normative vocabulary and compatibility levels for AgentPlat-compatible runtimes. **Status:** specified; individual capabilities may be implemented, experimental or research-only.

## Normative concepts

An AgentPlat Agent Room is a scoped collaboration workspace. An AgentPlat Handoff is a bounded, typed transfer of execution context and ownership. An artifact is a durable, addressable work product with provenance. A memory scope limits retrieval and writes to an authority boundary. The AgentPlat Evidence Boundary separates implementation claims from empirical validation.

## Compatibility levels

Level 1 covers Agent Rooms. Level 2 covers artifacts, handoffs and scoped memory. Level 3 covers Collective Runtime lifecycle coordination. Level 4 covers Agent Mesh distributed coordination. A runtime may claim only levels whose conformance tests pass.

Machine-readable metadata is in `spec/agentplat-spec-v1.json`; protocol-specific documents are in this directory.


## Room export

The [V1 Room schema](../../spec/schemas/room.schema.json) uses `state`.
The SDK's `exportRoomV1(room)` in `@agentplat/rooms` preserves the Room's
fields and adds the V1 state.

| SDK `status` | V1 `state` |
| --- | --- |
| `active` | `active` |
| `paused` | `paused` |
| `completed` | `closed` |
| `archived` | `closed` |

The exported `status` extension preserves the distinction between completion
and archive, and the export retains SDK metadata and timestamps. A V1-only
consumer that strips extensions loses that distinction. When reading a V1
record, use a retained `status` that maps to its `state`, or recover the
original Room from the SDK store. A bare `closed` state is ambiguous. Membership
is stored separately by the SDK. Consumers that need the optional `members`
property can supply the corresponding participant IDs from the Room membership list.

## Running the reference conformance suites

After building the workspace, run `corepack pnpm run verify:agentplat-conformance`.
Pass `--level 1`, `--level 2`, `--level 3` or `--level 4` to select a single
level. Each suite includes reference cases and checks that an intentionally
deviating implementation fails a named requirement. Level 4 uses the Mesh
conformance harness and stateful allocation and recovery suites. These are
deterministic software checks within the AgentPlat Evidence Boundary.
