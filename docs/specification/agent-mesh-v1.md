# AgentPlat Agent Mesh v1

**Defines:** distributed peer coordination and protocol compatibility. **Status:** implemented protocol components with versioned operational/research evidence.

Use the Agent Mesh protocol, crypto, transport, HTTP and persistence packages together. Consult `docs/agent-mesh/compatibility.md`, protocol fixtures and release evidence before claiming compatibility or resilience.

## Stateful Work and Lease checks

| Requirement | Executable coverage |
| --- | --- |
| Progress, checkpoints and results bind the active assignment, exact causal head and lease. Terminal results and their identifiers cannot be reused for a different record. | [Assignee execution trail and terminal result](../../tests/mesh-assignment.test.mjs) and [owner retention](../../tests/mesh-allocation.test.mjs). |
| Release and cancellation bind the current authority and close the assignment once. Accounting releases an uncommitted reservation and preserves committed budget. | [Renewed release and cancellation](../../tests/mesh-assignment.test.mjs) and [owner accounting](../../tests/mesh-allocation.test.mjs). |
| Renewal advances one exact predecessor within the active term and Objective policy limits. | [Renewal chaining, expiry, authority and forks](../../tests/mesh-assignment.test.mjs). |
| A takeover proposal waits for recovery grace and binds the expired lease head. | [Witnessed recovery, premature and stale proposals](../../tests/mesh-recovery.test.mjs). |
| A witness vote binds a retained proposal and a witness cannot equivocate for the same epoch. | [Witnessed recovery, unknown proposals and conflicting votes](../../tests/mesh-recovery.test.mjs). |
| A certificate must resolve the proposal and its quorum of votes before fencing the prior assignment. | [Witnessed recovery, insufficient quorum and missing votes](../../tests/mesh-recovery.test.mjs) and [minority and no-quorum scenarios](../../tests/mesh-alpha2-resilience.test.mjs). |

Run `corepack pnpm run verify:agentplat-conformance --level 4` after building
the workspace. The Node test summary reports passed, failed, skipped and TODO
cases separately.
