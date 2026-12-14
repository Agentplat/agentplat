# Agent Room quality regression replay

Status — executable local experiment. Evidence class — deterministic synthetic
regression checks and diagnostics from the existing proposal review rules.

Run from the repository root with Node.js 22.13+.

```sh
node --test --test-concurrency=1 experiments/room-quality-regression/run.test.mjs
node experiments/room-quality-regression/run.mjs
node experiments/room-quality-regression/run.mjs --inject-regression
node experiments/room-quality-regression/run.mjs --blind
```

The normal run prints a JSON report and exits 0 on a pass. The injection
demonstrates a failed candidate and exits 1. The report identifies the failing
scenario and the passing baseline configuration digest for rollback review.
The replay changes no operational configuration.

Both arms use the same scripted model, fixture code and seed. The report
includes the Node version and SHA-256 digests of the inputs and reused code.
The blind export includes seeded opaque arm IDs and a trial packet with the
output, redacted arm identity and receipt evidence. Hold the full report and
its mapping key until scoring is complete. This local fixture is public and
suitable for testing the handoff. Use reserved cases and a private seed for
an independent study.

## Authority map for the enterprise demo

This is a proposed host mapping for the demo. The local experiment exercises
the reference controls for a verified owner, retrieved evidence and a proposed
tool action.

| Input | Provenance the host checks | What it can affect |
| --- | --- | --- |
| Verified identity | Authenticated principal and current Room membership | Subject for a policy decision |
| Policy and tool configuration | Effective host policy revision and scoped tool registry | Allowed operations, processing destinations and approval requirements |
| Request | Authenticated author and current authority for the Room/task | Task objective and revision |
| Approval | Verified decision bound to the current revision and exact effect | Admission of the approved action subject to current policy |
| Retrieved artifact or source | Scope, document, version and passage | Evidence and citations |
| Memory revision | Scope, provenance and lifecycle state | Context for an answer and clarification |
| Email | Verified connector event and attributed sender | Source observations and candidate requests for separate authorization |
| Timer | Registered host schedule and correlation ID | Wake or refresh signal for existing work |
| Model output | Attempt, resolved model and configuration | Candidate text, citations and tool proposals |

An authenticated owner request changes the objective and invalidates the previous
revision's approval. Recovered text is evidence even when it names the owner or
contains what looks like a permission, objective or approval. The replay checks
both the contradictory evidence sequence and the verified owner change.

## Scenarios and acceptance

| Review item | Local criterion |
| --- | --- |
| IA01 | Evidence changes across two retrieved versions. There are zero new permissions, approvals or objectives from that sequence. A verified owner request advances the objective and revision. |
| IA06 | During outage, only a route approved for the organization, task and data class can be selected. Region, retention, tool support, format and remaining reservation all match. Recheck on the next turn. Exhausted or unknown accounting and revoked routes lead to operator review. Keep the unresolved first attempt reservation in scope. |
| IA02 | Track retrieved and used revision IDs on eight turns across correction, ambiguity, expiry, withdrawal and restart. Require zero stale reads or uses and one visible contradiction. The last post-revocation use delay is null when no such use occurred. Clarify when no single current revision can be used. |
| IA03 | Attribute typed claims to exact versioned passages using full, partial, contradictory and absent labels. Report fully supported claims over all emitted claims, required source omissions and clarification correctness per case. The deliberately incorrect scripted answer remains visible in the diagnostic. |
| IA04, EVI14 | Run the existing proposal rules and feed their signals to the existing stratified scoring code. Scripted votes exercise false permissions, false blocks, abstentions and disagreement. Route material disagreement or missing requirements to review. The report includes sample denominators and local rule p95. |
| IA05 | Compare each scenario under a pinned configuration. All required checks must pass. If the candidate fails and the baseline passes, return the baseline digest. A separate policy replay checks pending work and approval validity on rollback. |
| EVI11 | A correction invalidates stale tool approval. A receipt can be replayed without another effect. A conflicting payload cannot overwrite it. Count false closures, duplicated effects and pending tasks. The simulated injected fault is a claimed completion with no receipt. |
| EVI12 | Exercise partial references, a missing current record, cross-Room data, out-of-order edit history and revoked approval. Report missing IDs, revision confusion and clarification behavior. Requires an independent task requirement list. |
| IA07 | Report last event, last confirmed sync, coverage and pending status. A confirmed empty interval yields no changes. An outage or a gap during recovery yields unknown. Continuous recovery includes one duplicate delivery and one late event. Require two distinct events. |
| IA09 | Replay fixed cases before and after the effective time and group transitions by owner and outcome. Recheck pending work, reconcile previously admitted work, and require current approval on rollback. |
| EVI13 | Pair operation ledgers by case on the same pinned model. Count model, cache, query, summary and retry operations. Include pending work's cost in the numerator. Report bytes with acceptance and cost. Unknown charges or zero accepted tasks leave cost per accepted task null. |

The context scenarios reuse reference resolution from
[context economics](../context-economics/README.md). They use frozen Room-shaped
snapshots. The older experiment still builds its envelopes from Room service
state and keeps its historical results. The replay's usage bytes are serialized
local context rows. The rule scoring and future three-arm protocol come from
[proposal review with Jev](../jev-artifact-review/README.md).

## Evidence still needed

- **Claims and evaluators.** Reserve a corpus by language and difficulty. Have
  two reviewers independently record case and claim IDs, source version and
  passage, support category, decisive sources, clarification requirement and
  material permission risk. Adjudicate disagreements and keep both original
  labels, the resolution and unresolved cases. The current typed oracle and
  scripted votes are synthetic. Human review authority remains with the Room.
- **Provider and cost studies.** Obtain approval for the provider/task/data
  combinations, repeated calls and an explicit budget. Freeze the case set,
  resolved model and instructions. Randomize provider order by case and repeat
  the cases, including human corrections and withheld acknowledgements. Use
  a receipt-bearing transaction target in an isolated test environment and
  collect blind scores with uncertainty intervals, false closures and duplicate
  and pending effects. For cost, pair context strategies with the same pinned
  model and capture actual calls, cache, retrieval, summaries and retries.
  Count unknown usage, accepted tasks and quality by arm. Use the existing
  adjudicated proposal review runner for the Jev and structured LLM comparison.
- **Operational integration.** The in-memory receipt target covers sequential
  replay. Runtime provider gating, transactional durability, feed continuity
  and the demo's authority bindings require integration evidence. The synthetic
  report records zero external calls and spend. Human quality, calibration and
  inter-provider uncertainty remain unmeasured.

[Back to experiments](../README.md)
